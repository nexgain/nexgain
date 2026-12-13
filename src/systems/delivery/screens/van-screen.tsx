// NexGain Delivery & Logistics, owner: add or edit a van (/delivery/van/new or /delivery/van/[id]).
// Rego + expiry, service due (date and/or km), odometer, e-tag, tank size (for
// fuel alerts). Reminders show on Fleet and Home a fortnight before.
import { useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Text } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';

import { dlStyles as st, Message, OptionalDate } from '../components/dl-ui';
import { deleteVan, saveVan, useDelivery, type VanDraft } from '../data/delivery';
import { numOrNull } from '../data/numbers';

const EMPTY: VanDraft = { name: '', rego: '', makeModel: '', regoExpiry: null, serviceDueOn: null, serviceDueKm: null, odometerKm: null, etagNumber: '', tankLitres: null, active: true, notes: '' };

export function VanScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const d = useDelivery();
  const isNew = id === 'new';
  const existing = d.vans.find((v) => v.id === id) ?? null;
  const [v, setV] = useState<VanDraft>(EMPTY);
  const [odo, setOdo] = useState('');
  const [dueKm, setDueKm] = useState('');
  const [tank, setTank] = useState('');
  const [ready, setReady] = useState(isNew);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  // Fill the form once the data has loaded (once only).
  if (!(ready || !existing)) {
    setV(existing);
    setOdo(existing.odometerKm?.toString() ?? '');
    setDueKm(existing.serviceDueKm?.toString() ?? '');
    setTank(existing.tankLitres?.toString() ?? '');
    setReady(true);
  }

  if (!isNew && !existing) {
    return (
      <OwnerScreen>
        <PageHeader title="Van" onBack={() => goBack('/delivery/fleet' as Href)} />
        <Text style={st.muted}>{d.loaded ? 'This van has been removed.' : 'Loading…'}</Text>
      </OwnerScreen>
    );
  }

  const set = (changes: Partial<VanDraft>) => setV((x) => ({ ...x, ...changes }));

  async function save() {
    setBusy(true);
    const err = await saveVan({ ...v, id: isNew ? undefined : id, odometerKm: numOrNull(odo), serviceDueKm: numOrNull(dueKm), tankLitres: numOrNull(tank) });
    setBusy(false);
    if (err) return setError(err);
    goBack('/delivery/fleet' as Href);
  }

  return (
    <OwnerScreen>
      <PageHeader title={isNew ? 'Add a van' : v.name || 'Van'} onBack={() => goBack('/delivery/fleet' as Href)} />
      <Message text={error} />
      <Card>
        <FormField label="Name">
          <TextField value={v.name} onChangeText={(name) => set({ name })} placeholder="e.g. Van 1" maxLength={60} accessibilityLabel="Van name" />
        </FormField>
        <FormField label="Rego">
          <TextField value={v.rego} onChangeText={(rego) => set({ rego })} autoCapitalize="characters" maxLength={12} placeholder="e.g. 123ABC" accessibilityLabel="Rego" />
        </FormField>
        <FormField label="Make & model">
          <TextField value={v.makeModel} onChangeText={(makeModel) => set({ makeModel })} maxLength={80} placeholder="e.g. Toyota HiAce" accessibilityLabel="Make and model" />
        </FormField>
        <FormField label="Rego expiry">
          <OptionalDate label="Rego expiry" value={v.regoExpiry} onChange={(regoExpiry) => set({ regoExpiry })} />
        </FormField>
      </Card>
      <Card title="Servicing">
        <FormField label="Next service date">
          <OptionalDate label="Service date" value={v.serviceDueOn} onChange={(serviceDueOn) => set({ serviceDueOn })} />
        </FormField>
        <FormField label="Next service at (km)">
          <TextField value={dueKm} onChangeText={setDueKm} keyboardType="number-pad" placeholder="e.g. 120000" accessibilityLabel="Service due kilometres" />
        </FormField>
        <FormField label="Odometer now (km)">
          <TextField value={odo} onChangeText={setOdo} keyboardType="number-pad" placeholder="Updated by each pre-start check" accessibilityLabel="Odometer" />
        </FormField>
      </Card>
      <Card title="Fuel & tolls">
        <FormField label="Tank size (litres)">
          <TextField value={tank} onChangeText={setTank} keyboardType="decimal-pad" placeholder="e.g. 70 (warns about bigger fill-ups)" accessibilityLabel="Tank size" />
        </FormField>
        <FormField label="E-tag number (if the van has its own)">
          <TextField value={v.etagNumber} onChangeText={(etagNumber) => set({ etagNumber })} maxLength={40} accessibilityLabel="Van e-tag number" />
        </FormField>
        <FormField label="Notes">
          <TextField value={v.notes} onChangeText={(notes) => set({ notes })} multiline maxLength={500} accessibilityLabel="Notes" />
        </FormField>
        <SwitchRow label="On the road" hint="Turn off while it's sold or off the road for a while." value={v.active} onChange={(active) => set({ active })} />
      </Card>
      <Button label={busy ? 'Saving…' : 'Save van'} onPress={save} disabled={busy || d.sample} />
      {!isNew ? <Button label="Delete van" variant="secondary" onPress={() => setConfirm(true)} disabled={busy || d.sample} /> : null}
      <ConfirmDialog
        visible={confirm}
        message={`Delete ${v.name}? Its history (shifts, fuel, tolls) is kept but no longer linked to it.`}
        confirmLabel="Delete"
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          setConfirm(false);
          const err = await deleteVan(id);
          if (err) return setError(err);
          router.replace('/delivery/fleet' as Href);
        }}
      />
    </OwnerScreen>
  );
}
