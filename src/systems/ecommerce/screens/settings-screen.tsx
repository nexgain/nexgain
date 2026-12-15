// NexGain E-commerce: Settings (More › Settings). The answers from sign-up,
// changeable any time without signing up again:
//   * what they sell (business type), where they sell, how they fulfil orders
//   * staff: switching it on shows Employees, Payroll, Roster, Leave, Super, STP
//     and the staff invite code (like a solo real estate agent becoming an agency)
//   * contractors, selling in person (card machine connections), and how many
//     days after ordering an order counts as late.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { systemLink } from '@/components/leave/links';
import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { router } from '@/lib/nav';

import { ecStyles as s } from '../components/ec-ui';
import { ECOMMERCE_TYPES, FULFILMENT_METHODS, SELLING_CHANNELS, type FulfilmentMethod } from '../constants/ecommerce-types';
import { addMissingChannels, saveEcSettings, useEcommerce } from '../data/ecommerce';

export function EcommerceSettingsScreen() {
  const ec = useEcommerce();
  if (!ec.loaded) {
    return (
      <OwnerScreen>
        <Text style={s.muted}>Loading…</Text>
      </OwnerScreen>
    );
  }
  return <Form key={JSON.stringify(ec.settings)} />;
}

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

function Form() {
  const ec = useEcommerce();
  const business = useBusiness();
  const [type, setType] = useState(ec.settings.businessType);
  const [channels, setChannels] = useState(ec.settings.channels);
  const [fulfilment, setFulfilment] = useState<FulfilmentMethod[]>(ec.settings.fulfilment);
  const [hasStaff, setHasStaff] = useState(ec.settings.hasStaff);
  const [contractors, setContractors] = useState(ec.settings.usesContractors);
  const [inPerson, setInPerson] = useState(ec.settings.sellsInPerson);
  const [days, setDays] = useState(String(ec.settings.shipWithinDays));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  async function save() {
    setMessage(null);
    const d = Number(days.trim());
    if (!Number.isInteger(d) || d < 0 || d > 60) return setMessage({ text: 'Ship within is a whole number of days from 0 to 60.', error: true });
    if (channels.length === 0) return setMessage({ text: 'Choose at least one place you sell.', error: true });
    const staffSwitchedOn = hasStaff && !ec.settings.hasStaff;
    setBusy(true);
    const e =
      (await saveEcSettings({ businessType: type, channels, fulfilment, hasStaff, usesContractors: contractors, sellsInPerson: inPerson, shipWithinDays: d })) ??
      (await addMissingChannels(channels));
    setBusy(false);
    if (e) return setMessage({ text: e, error: true });
    setMessage({ text: staffSwitchedOn ? 'Saved. Employees, Payroll, Roster and Leave are now in More › Team. Set up Single Touch Payroll before you pay anyone.' : 'Saved.' });
    if (staffSwitchedOn && business?.country === 'AU') router.push(systemLink('/stp/setup') as never);
  }

  return (
    <OwnerScreen>
      <PageHeader title="Settings" subtitle="How your online store runs." onBack={() => goBack('/ecommerce/menu' as never)} />

      <Card title="What you sell">
        <View style={styles.chips}>
          {ECOMMERCE_TYPES.map((t) => (
            <Chip key={t.id} label={t.name} on={type === t.id} onPress={() => setType(t.id)} radio />
          ))}
        </View>
      </Card>

      <Card title="Where you sell">
        <View style={styles.chips}>
          {SELLING_CHANNELS.map((c) => (
            <Chip key={c.id} label={c.name} on={channels.includes(c.id)} onPress={() => setChannels(toggle(channels, c.id))} />
          ))}
        </View>
        <Text style={s.muted}>Each one becomes a sales channel. Connect them in More › Integrations as connections become available.</Text>
      </Card>

      <Card title="How you fulfil orders">
        <View style={styles.chips}>
          {FULFILMENT_METHODS.map((f) => (
            <Chip key={f.id} label={f.name} on={fulfilment.includes(f.id)} onPress={() => setFulfilment(toggle(fulfilment, f.id))} />
          ))}
        </View>
        <FormField label="Orders count as late if not shipped within (days)">
          <TextField value={days} onChangeText={setDays} keyboardType="number-pad" placeholder="2" accessibilityLabel="Ship within days" maxLength={2} />
        </FormField>
      </Card>

      <Card title="Your team" icon={OwnerIcons.people}>
        <SwitchRow
          label="I have staff"
          hint="Shows Employees, Payroll, Roster, Leave, Super, Single Touch Payroll and your staff invite code."
          value={hasStaff}
          onChange={setHasStaff}
        />
        {!hasStaff && ec.settings.hasStaff ? <Text style={s.warn}>Switching staff off hides payroll and the team pages. Nothing is deleted.</Text> : null}
        <SwitchRow label="I use contractors" hint="VAs, photographers, designers... Shows Contractors and Contractor Invoices." value={contractors} onChange={setContractors} />
        <SwitchRow
          label="I also sell in person"
          hint="Markets and pop-ups: shows the card machine connections (Square, Stripe, Tyro) in Integrations."
          value={inPerson}
          onChange={setInPerson}
        />
      </Card>

      {message ? <Text style={message.error ? s.danger : styles.ok}>{message.text}</Text> : null}
      <Button label={busy ? 'Saving…' : 'Save'} onPress={save} disabled={busy} />
    </OwnerScreen>
  );
}

function Chip({ label, on, onPress, radio }: { label: string; on: boolean; onPress: () => void; radio?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={radio ? 'radio' : 'checkbox'}
      accessibilityState={radio ? { selected: on } : { checked: on }}
      style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && s.pressed]}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { minHeight: 38, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.pill, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, justifyContent: 'center' },
  chipOn: { borderColor: C.accent, backgroundColor: C.accentSoft },
  chipText: { color: C.text, fontSize: 14, fontWeight: '600' },
  chipTextOn: { color: C.accent },
  ok: { color: C.success, fontSize: 14, fontWeight: '600' },
});
