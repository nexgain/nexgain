// Owner sign-up step 4, NexGain E-commerce only (in place of "Services"):
//   where they sell, how they fulfil orders, staff (No = payroll, roster,
//   employees, super, STP and invites are hidden until switched on in
//   Settings), contractors, selling in person (card machine connections), and
//   the product categories (preset for their business type, editable).
// Country, currency, GST and the default super fund are asked on the usual
// Financial step (super only when they have staff).
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, Field, Icon, Note, SignupColors as C } from '@/components/signup/fields';
import type { SignupData, StepProps } from '@/components/signup/types';

import {
  cleanEcCategories,
  FULFILMENT_METHODS,
  findEcommerceType,
  presetEcCategories,
  SELLING_CHANNELS,
  suggestedFulfilment,
} from '../../constants/ecommerce-types';

/** What's still needed on this step (field -> message). */
export function ecommerceStepErrors(d: Pick<SignupData, 'ecChannels' | 'ecFulfilment' | 'ecHasStaff' | 'ecContractors' | 'ecInPerson' | 'ecCategories'>) {
  const e: Record<string, string | null> = {
    channels: d.ecChannels.length === 0 ? 'Choose at least one place you sell.' : null,
    fulfilment: d.ecFulfilment.length === 0 ? 'Choose how you fulfil orders.' : null,
    staff: d.ecHasStaff === null ? 'Choose whether you have staff.' : null,
    contractors: d.ecContractors === null ? 'Choose whether you use contractors.' : null,
    inPerson: d.ecInPerson === null ? 'Choose whether you also sell in person.' : null,
    categories: cleanEcCategories(d.ecCategories).length === 0 ? 'Add at least one product category.' : null,
  };
  return Object.fromEntries(Object.entries(e).filter((x): x is [string, string] => !!x[1]));
}

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export function StepEcommerce({ data, update, onNext }: StepProps) {
  const [tried, setTried] = useState(false);
  const type = findEcommerceType(data.ecType);
  const errors = ecommerceStepErrors(data);
  const err = (k: string) => (tried ? errors[k] : undefined);

  // A new business type chosen: start from its preset categories and usual fulfilment.
  useEffect(() => {
    const changes: Partial<SignupData> = {};
    if (data.ecCategoriesFor !== data.ecType) Object.assign(changes, { ecCategoriesFor: data.ecType, ecCategories: presetEcCategories(data.ecType) });
    if (data.ecFulfilmentFor !== data.ecType) Object.assign(changes, { ecFulfilmentFor: data.ecType, ecFulfilment: suggestedFulfilment(data.ecType) });
    if (Object.keys(changes).length) update(changes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.ecType]);

  // Selling at markets / pop-ups is selling in person.
  function toggleChannel(id: string) {
    const ecChannels = toggle(data.ecChannels, id);
    update(id === 'markets' && ecChannels.includes('markets') ? { ecChannels, ecInPerson: true } : { ecChannels });
  }

  const list = data.ecCategories;

  return (
    <>
      <Field label="Where do you sell?" hint="Choose all that apply. Each one becomes a sales channel you can connect later." error={err('channels')}>
        <View style={styles.chips}>
          {SELLING_CHANNELS.map((c) => (
            <Chip key={c.id} label={c.name} on={data.ecChannels.includes(c.id)} onPress={() => toggleChannel(c.id)} />
          ))}
        </View>
      </Field>

      <Field label="How do you fulfil orders?" hint="Choose all that apply." error={err('fulfilment')}>
        <View style={styles.chips}>
          {FULFILMENT_METHODS.map((f) => (
            <Chip key={f.id} label={f.name} on={data.ecFulfilment.includes(f.id)} onPress={() => update({ ecFulfilment: toggle(data.ecFulfilment, f.id) })} />
          ))}
        </View>
      </Field>

      <Field
        label="Do you have staff?"
        hint={
          data.ecHasStaff === false
            ? 'Payroll, rostering, employees, super and Single Touch Payroll stay hidden. Switch them on any time in More › Settings.'
            : 'Employees who pack orders, answer customers or help run the store.'
        }
        error={err('staff')}>
        <Pair yes="Yes" no="No, just me" value={data.ecHasStaff} onChange={(ecHasStaff) => update({ ecHasStaff })} />
      </Field>

      <Field label="Do you use contractors?" hint="VAs, photographers, designers and other ABN contractors." error={err('contractors')}>
        <Pair yes="Yes" no="No" value={data.ecContractors} onChange={(ecContractors) => update({ ecContractors })} />
      </Field>

      <Field label="Do you also sell in person?" hint="Markets or pop-ups. If yes, you can connect a card machine (Square, Stripe or Tyro)." error={err('inPerson')}>
        <Pair yes="Yes" no="No" value={data.ecInPerson} onChange={(ecInPerson) => update({ ecInPerson })} />
      </Field>

      <Field
        label="Your product categories"
        hint={`Suggested for ${type && !type.other ? type.name.toLowerCase() : 'your store'}. Rename, delete or add your own. You can change these later.`}
        error={err('categories')}>
        <View style={styles.list}>
          {list.map((c, i) => (
            <View key={c.key} style={styles.row}>
              <TextInput
                value={c.name}
                onChangeText={(name) => update({ ecCategories: list.map((x) => (x.key === c.key ? { ...x, name } : x)) })}
                placeholder="Category name"
                placeholderTextColor={C.muted}
                maxLength={60}
                accessibilityLabel={`Category ${i + 1}`}
                style={styles.input}
              />
              <Pressable
                onPress={() => update({ ecCategories: list.filter((x) => x.key !== c.key) })}
                accessibilityRole="button"
                accessibilityLabel={`Delete ${c.name || 'this category'}`}
                hitSlop={8}
                style={({ pressed }) => [styles.delete, pressed && styles.pressed]}>
                <Icon name={{ ios: 'trash', android: 'delete', web: 'delete' }} color={C.danger} size={16} />
              </Pressable>
            </View>
          ))}
          {list.length === 0 && <Text style={styles.muted}>No categories yet. Add your first one.</Text>}
        </View>
        <Button
          label="Add category"
          variant="secondary"
          icon={{ ios: 'plus', android: 'add', web: 'add' }}
          onPress={() => update({ ecCategories: [...list, { key: `custom:${Date.now()}`, name: '' }] })}
        />
      </Field>
      <Note>Country, currency, GST{data.ecHasStaff ? ' and your default super fund' : ''} come next.</Note>

      <Button
        label="Next"
        arrow
        onPress={() => {
          setTried(true);
          if (Object.keys(errors).length === 0) onNext();
        }}
      />
    </>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }} style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.pressed]}>
      {on ? <Icon name={{ ios: 'checkmark', android: 'check', web: 'check' }} color={C.primary} size={13} /> : null}
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

/** Two buttons side by side; nothing chosen until they tap one. */
function Pair({ yes, no, value, onChange }: { yes: string; no: string; value: boolean | null; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.pair} accessibilityRole="radiogroup">
      {[
        { label: yes, v: true },
        { label: no, v: false },
      ].map((o) => (
        <Pressable
          key={o.label}
          onPress={() => onChange(o.v)}
          accessibilityRole="radio"
          accessibilityState={{ selected: value === o.v }}
          style={({ pressed }) => [styles.pairButton, value === o.v && styles.chipOn, pressed && styles.pressed]}>
          <Text style={[styles.chipText, value === o.v && styles.chipTextOn]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1.5, borderColor: C.border, backgroundColor: C.field },
  chipOn: { borderColor: C.primary, backgroundColor: C.primarySoft },
  chipText: { color: C.text, fontSize: 14, fontWeight: '600' },
  chipTextOn: { color: C.primary },
  pair: { flexDirection: 'row', gap: 8 },
  pairButton: { flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1.5, borderColor: C.border, backgroundColor: C.field },
  list: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1, minHeight: 46, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1.5, borderColor: C.border, backgroundColor: C.field, color: C.text, fontSize: 15 },
  delete: { width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.dangerSoft },
  muted: { color: C.textSecondary, fontSize: 14 },
});
