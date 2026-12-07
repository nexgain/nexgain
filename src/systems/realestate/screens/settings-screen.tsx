// NexGain Real Estate: settings (More › Real estate settings).
//   "It's just me" (solo) or "I run an agency with staff" (e.g. a solo agent
//   who hires their first agent switches to the agency option), the default
//   agency fee % (GST included; editable on each listing) and, for agencies,
//   the default commission split %.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { router } from '@/lib/nav';
import { systemLink } from '@/components/leave/links';

import { reStyles as s } from '../components/re-ui';
import { saveReSettings, useRealEstate, type ReMode } from '../data/realestate';

export function RealEstateSettingsScreen() {
  const re = useRealEstate();
  if (!re.loaded) return <OwnerScreen><Text style={s.muted}>Loading…</Text></OwnerScreen>;
  return <Form key={`${re.settings.mode}-${re.settings.defaultFeePercent}-${re.settings.defaultSplitPercent}`} />;
}

function Form() {
  const re = useRealEstate();
  const business = useBusiness();
  const [mode, setMode] = useState<ReMode>(re.settings.mode);
  const [fee, setFee] = useState(String(re.settings.defaultFeePercent));
  const [split, setSplit] = useState(String(re.settings.defaultSplitPercent));
  const [minAnnual, setMinAnnual] = useState(re.settings.coMinAnnual ? String(re.settings.coMinAnnual) : '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  async function save() {
    setMessage(null);
    const f = Number(fee.replace(/[%\s]/g, ''));
    const sp = Number(split.replace(/[%\s]/g, ''));
    if (!Number.isFinite(f) || f < 0 || f > 20) return setMessage({ text: 'The agency fee is a % from 0 to 20 (e.g. 2.2).', error: true });
    if (mode === 'agency' && (!Number.isFinite(sp) || sp < 0 || sp > 100)) return setMessage({ text: 'The commission split is a % from 0 to 100 (e.g. 40).', error: true });
    const min = minAnnual.trim() === '' ? null : Number(minAnnual.replace(/[$,s]/g, ''));
    if (min !== null && (!Number.isFinite(min) || min < 0)) return setMessage({ text: 'Check the minimum earnings amount (dollars per year).', error: true });
    const becameAgency = mode === 'agency' && re.settings.mode === 'solo';
    setBusy(true);
    const e = await saveReSettings({ mode, defaultFeePercent: Math.round(f * 1000) / 1000, defaultSplitPercent: Number.isFinite(sp) ? Math.round(sp * 100) / 100 : re.settings.defaultSplitPercent, coMinAnnual: mode === 'agency' ? min : re.settings.coMinAnnual ?? null });
    setBusy(false);
    if (e) return setMessage({ text: e, error: true });
    setMessage({ text: becameAgency ? 'Saved. You now have Agents, Rentals and Payroll. Set up Single Touch Payroll before you pay anyone.' : 'Saved.' });
    if (becameAgency && business?.country === 'AU') router.push(systemLink('/stp/setup') as never);
  }

  return (
    <OwnerScreen>
      <PageHeader title="Real estate settings" onBack={() => goBack('/realestate/menu' as never)} />
      <Card title="How you work" icon={OwnerIcons.people}>
        <Choice selected={mode === 'solo'} title="It's just me" detail="A solo agent with no employees. No payroll, super, agents or commission splits." onPress={() => setMode('solo')} />
        <Choice selected={mode === 'agency'} title="I run an agency with staff" detail="Sales agents and property managers, commission splits, rentals and payroll." onPress={() => setMode('agency')} />
        {mode === 'solo' && re.settings.mode === 'agency' ? <Text style={s.warn}>Switching back to solo hides Agents, Rentals and Payroll. Nothing is deleted.</Text> : null}
      </Card>
      <Card title="Fees and commission" icon={OwnerIcons.percent}>
        <FormField label="Default agency fee % (GST included)">
          <TextField value={fee} onChangeText={setFee} keyboardType="decimal-pad" placeholder="e.g. 2.2" accessibilityLabel="Default agency fee percent" />
        </FormField>
        <Text style={s.muted}>Used for new listings; you can change it on each listing.</Text>
        {mode === 'agency' ? (
          <>
            <FormField label="Default commission split (agent’s %)">
              <TextField value={split} onChangeText={setSplit} keyboardType="decimal-pad" placeholder="e.g. 40" accessibilityLabel="Default commission split percent" />
            </FormField>
            <Text style={s.muted}>The agent’s share of each sale’s agency fee. Each agent can have their own split.</Text>
            <FormField label="Commission-only minimum earnings test ($ per year)">
              <TextField value={minAnnual} onChangeText={setMinAnnual} keyboardType="decimal-pad" placeholder="Not set" accessibilityLabel="Minimum earnings test per year" />
            </FormField>
            <Text style={s.muted}>From the Real Estate Industry Award (check the current figure on the Fair Work website). NexGain warns you on the Agents page if a commission-only employee is on track to earn less than this in a year.</Text>
          </>
        ) : null}
      </Card>
      {message ? <Text style={message.error ? s.danger : s.ok}>{message.text}</Text> : null}
      <Button label={busy ? 'Saving…' : 'Save'} onPress={save} disabled={busy} />
    </OwnerScreen>
  );
}

function Choice({ selected, title, detail, onPress }: { selected: boolean; title: string; detail: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected }} style={[styles.choice, selected && styles.choiceOn]}>
      <View style={[styles.radio, selected && styles.radioOn]}>{selected ? <View style={styles.dot} /> : null}</View>
      <View style={styles.flex}>
        <Text style={s.title}>{title}</Text>
        <Text style={s.muted}>{detail}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, padding: Spacing.three - 4, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  choiceOn: { borderColor: C.accent, backgroundColor: C.accentSoft },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: C.inputBorder, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: C.accent },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.accent },
});
