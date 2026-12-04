// Owner sign-up step 4, NexGain Entertainment & Leisure only: the venue's
// sales types (how income is split on Sales and Home, e.g. Lane hire, Shoe
// hire, Parties & groups). The chosen venue type suggests them; the owner can
// rename, add or delete them here, and any time later in Sales › Sales types.
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, Field, Icon, Input, Note, SignupColors as C } from '@/components/signup/fields';
import type { StepProps } from '@/components/signup/types';
import { cleanSalesTypes } from '@/systems/leisure/constants/leisure-types';

export function StepSalesTypes({ data, update, onNext }: StepProps) {
  const [tried, setTried] = useState(false);
  const [newName, setNewName] = useState('');
  const categories = data.leisureSalesTypes;
  const clean = cleanSalesTypes(categories);
  const error = clean.length === 0 ? 'Add at least one sales type (you can change them later).' : null;

  const set = (next: string[]) => update({ leisureSalesTypes: next });

  function add() {
    const name = newName.trim();
    if (!name) return;
    set([...categories, name]);
    setNewName('');
  }

  return (
    <>
      <Note>These are the ways your venue makes money. Your income is split by them on the Sales tab and Home screen. Rename, add or delete them now, or any time later in Sales › Sales types.</Note>

      <Field label="Sales types" error={tried && error ? error : undefined}>
        <View style={styles.list}>
          {categories.map((name, i) => (
            <View key={i} style={styles.row}>
              <View style={styles.flex}>
                <Input
                  value={name}
                  onChangeText={(text) => set(categories.map((c, j) => (j === i ? text : c)))}
                  placeholder="Sales type, e.g. Lane hire"
                  accessibilityLabel={`Sales type ${i + 1}`}
                  maxLength={60}
                />
              </View>
              <Pressable
                onPress={() => set(categories.filter((_, j) => j !== i))}
                accessibilityRole="button"
                accessibilityLabel={`Delete ${name || 'sales type'}`}
                hitSlop={8}
                style={({ pressed }) => [styles.delete, pressed && styles.pressed]}>
                <Icon name={{ ios: 'trash', android: 'delete', web: 'delete' }} color={C.textSecondary} size={16} />
              </Pressable>
            </View>
          ))}
        </View>
      </Field>

      <Field label="Add a sales type" optional>
        <View style={styles.row}>
          <View style={styles.flex}>
            <Input
              value={newName}
              onChangeText={setNewName}
              placeholder="e.g. Birthday parties"
              accessibilityLabel="New sales type"
              maxLength={60}
              onSubmitEditing={add}
              returnKeyType="done"
            />
          </View>
          <Pressable
            onPress={add}
            disabled={!newName.trim()}
            accessibilityRole="button"
            accessibilityLabel="Add sales type"
            style={({ pressed }) => [styles.addButton, !newName.trim() && styles.disabled, pressed && styles.pressed]}>
            <Icon name={{ ios: 'plus', android: 'add', web: 'add' }} color={C.onPrimary} size={16} />
          </Pressable>
        </View>
      </Field>

      <Button
        label="Next"
        arrow
        onPress={() => {
          setTried(true);
          if (error) return;
          set(clean);
          onNext();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.4 },
  flex: { flex: 1 },
  list: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  delete: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  addButton: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.primary },
});
