// Owner sign-up, NexGain Entertainment & Leisure only: what kind of venue this
// is (Bowling alley, Arcade, Cinema...). Searchable and grouped into Games &
// Activities, Active & Adventure, and Shows & Nightlife. "Other – enter my own"
// lets them type their own. Picking a type shows the sales types it comes with.
// The types live in constants/leisure-types.ts (the one place to change them).
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Field, Icon, Input, SignupColors as C } from '@/components/signup/fields';
import type { SignupData } from '@/components/signup/types';
import {
  findLeisureType,
  LEISURE_CATEGORY,
  LEISURE_GROUPS,
  searchLeisureTypes,
  type LeisureType,
} from '@/systems/leisure/constants/leisure-types';

type Props = {
  data: SignupData;
  update: (changes: Partial<SignupData>) => void;
  hasError: boolean;
  error?: string | false;
};

const check = { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' } as const;
const search = { ios: 'magnifyingglass', android: 'search', web: 'search' } as const;

export function LeisureTypePicker({ data, update, hasError, error }: Props) {
  const chosen = findLeisureType(data.leisureType);
  const [query, setQuery] = useState('');
  const [own, setOwn] = useState(chosen?.other ? data.industryText : '');
  const found = searchLeisureTypes(query);

  function pick(type: LeisureType) {
    const name = type.other ? own.trim() : type.name;
    update({
      leisureType: type.id,
      industry: name ? { name, category: LEISURE_CATEGORY } : null,
      industryText: name,
    });
  }

  function typeOwn(text: string) {
    setOwn(text);
    const name = text.trim();
    update({ industry: name ? { name, category: LEISURE_CATEGORY } : null, industryText: name });
  }

  const row = (t: LeisureType) => {
    const selected = chosen?.id === t.id;
    return (
      <Pressable
        key={t.id}
        onPress={() => pick(t)}
        accessibilityRole="radio"
        accessibilityState={{ selected }}
        accessibilityLabel={t.name}
        style={({ pressed }) => [styles.row, selected && styles.rowOn, pressed && styles.pressed]}>
        <View style={styles.icon}>
          <Icon name={t.icon} color={C.primary} size={16} />
        </View>
        <Text style={styles.rowTitle}>{t.name}</Text>
        {selected && <Icon name={check} color={C.primary} size={20} />}
      </Pressable>
    );
  };

  return (
    <Field label="What type of venue are you?" error={error}>
      <Input
        value={query}
        onChangeText={setQuery}
        placeholder="Search, e.g. bowling, arcade, cinema"
        accessibilityLabel="Search venue types"
        icon={search}
        autoCorrect={false}
      />
      <View style={styles.list} accessibilityRole="radiogroup" accessibilityLabel={LEISURE_CATEGORY}>
        {LEISURE_GROUPS.map((group) => {
          const inGroup = found.filter((t) => t.group === group);
          if (inGroup.length === 0) return null;
          return (
            <View key={group} style={styles.group}>
              <Text style={styles.groupTitle}>{group}</Text>
              {inGroup.map(row)}
            </View>
          );
        })}
        {found.filter((t) => t.group === null).map(row)}
      </View>
      {chosen?.other && (
        <Input
          value={own}
          onChangeText={typeOwn}
          placeholder="Your type of venue, e.g. Axe throwing"
          accessibilityLabel="Your type of venue"
          maxLength={80}
          hasError={hasError && !own.trim()}
        />
      )}
      {chosen && (
        <View style={styles.preview} accessibilityLabel={`This venue comes with these sales types: ${chosen.salesTypes.join(', ')}`}>
          <Text style={styles.previewTitle}>This venue comes with these sales types</Text>
          <View style={styles.chips}>
            {chosen.salesTypes.map((s) => (
              <View key={s} style={styles.chip}>
                <Text style={styles.chipText}>{s}</Text>
              </View>
            ))}
          </View>
          <Text style={styles.previewNote}>You can rename, add or delete them in the next steps, or any time later in Sales.</Text>
        </View>
      )}
    </Field>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  list: { gap: 8 },
  group: { gap: 8, paddingTop: 4 },
  groupTitle: { color: C.textSecondary, fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    minHeight: 52,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: C.border,
    backgroundColor: C.field,
  },
  rowOn: { borderColor: C.primary, backgroundColor: C.primarySoft },
  icon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: C.primarySoft },
  rowTitle: { flex: 1, color: C.text, fontSize: 15, fontWeight: '500' },
  preview: { gap: 8, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: C.infoBorder, backgroundColor: C.primarySoft },
  previewTitle: { color: C.text, fontSize: 15, fontWeight: '700' },
  previewNote: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingVertical: 5, paddingHorizontal: 10, borderRadius: 999, backgroundColor: C.card, borderWidth: 1, borderColor: C.border },
  chipText: { color: C.text, fontSize: 13, fontWeight: '600' },
});
