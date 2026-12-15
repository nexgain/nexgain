// NexGain Delivery & Logistics, owner: parcels.
//   ParcelAddScreen (/delivery/parcel-add): type parcels in one by one (barcode,
//     name, phone, address), for a day and a client, optionally straight to a driver.
//   ParcelScreen (/delivery/parcel/[id]): one parcel: its journey, proof photo
//     or why it failed, change status / driver / day / address, delete.
import { useEffect, useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { DateField, FormField, OptionSheet, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Radius } from '@/constants/theme';
import { localParts, todayKey } from '@/data/business-time';

import { DlIcons, dlStyles as st, ListRow, Message, StatusTag } from '../components/dl-ui';
import { addParcels, deleteParcels, photoUrl, updateParcels, useDelivery, type ParcelDraft } from '../data/delivery';
import { dayKey, fromDayKey, shortDay } from '../data/numbers';
import { PARCEL_STATUS_LABEL, PARCEL_STATUSES } from '../data/types';

const blank = (dueOn: string, clientId: string | null): ParcelDraft => ({ barcode: '', recipientName: '', recipientPhone: '', address: '', suburb: '', postcode: '', notes: '', dueOn, clientId });

/** Pick a client / driver from a sheet (shared by the add and edit screens). */
function useNamePicker(options: { id: string; name: string }[], none: string) {
  const [open, setOpen] = useState(false);
  return {
    open: () => setOpen(true),
    sheet: (value: string | null, onPick: (id: string | null) => void, title: string) => (
      <OptionSheet
        visible={open}
        title={title}
        options={[none, ...options.map((o) => o.name)]}
        value={options.find((o) => o.id === value)?.name ?? none}
        onClose={() => setOpen(false)}
        onSelect={(n) => onPick(options.find((o) => o.name === n)?.id ?? null)}
      />
    ),
    label: (value: string | null) => options.find((o) => o.id === value)?.name ?? none,
  };
}

export function ParcelAddScreen() {
  const params = useLocalSearchParams<{ day?: string }>();
  const d = useDelivery();
  const [day, setDay] = useState(params.day || todayKey());
  const [clientId, setClientId] = useState<string | null>(d.clients[0]?.id ?? null);
  const [driver, setDriver] = useState<string | null>(null);
  const [rows, setRows] = useState<ParcelDraft[]>([blank(day, clientId)]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clients = useNamePicker(d.clients.map((c) => ({ id: c.id, name: c.name })), 'No client');
  const drivers = useNamePicker(d.drivers.map((x) => ({ id: x.employeeId, name: x.name })), 'Not yet');
  const set = (i: number, changes: Partial<ParcelDraft>) => setRows((l) => l.map((r, n) => (n === i ? { ...r, ...changes } : r)));

  async function save() {
    const list = rows.filter((r) => r.barcode.trim());
    if (list.length === 0) return setError('Enter at least one barcode.');
    setBusy(true);
    const res = await addParcels(list.map((r) => ({ ...r, dueOn: day, clientId, employeeId: driver, status: 'arrived' })));
    setBusy(false);
    if (res.error) return setError(res.error);
    goBack('/delivery/calendar' as Href);
  }

  return (
    <OwnerScreen>
      <PageHeader title="Add parcels" subtitle="Type them in. For lots, import a manifest instead." onBack={() => goBack('/delivery/calendar' as Href)} />
      <Message text={error} />
      <Card>
        <FormField label="Delivery day">
          <DateField label="Delivery day" value={fromDayKey(day)} onChange={(x) => setDay(dayKey(x))} />
        </FormField>
        <ListRow first icon={DlIcons.doc} title={clients.label(clientId)} detail="Client (sets the rate per drop)" onPress={clients.open} />
        <ListRow icon={DlIcons.person} title={drivers.label(driver)} detail="Give them straight to a driver (optional)" onPress={drivers.open} />
      </Card>
      {rows.map((r, i) => (
        <Card key={i} title={`Parcel ${i + 1}`}>
          <TextField value={r.barcode} onChangeText={(barcode) => set(i, { barcode })} placeholder="Barcode / tracking number" autoCapitalize="characters" autoCorrect={false} accessibilityLabel="Barcode" />
          <TextField value={r.recipientName} onChangeText={(recipientName) => set(i, { recipientName })} placeholder="Recipient’s name" accessibilityLabel="Recipient name" />
          <TextField value={r.recipientPhone} onChangeText={(recipientPhone) => set(i, { recipientPhone })} placeholder="Mobile (for texts)" keyboardType="phone-pad" accessibilityLabel="Recipient phone" />
          <TextField value={r.address} onChangeText={(address) => set(i, { address })} placeholder="Street address" accessibilityLabel="Address" />
          <View style={st.row}>
            <View style={st.flex}>
              <TextField value={r.suburb} onChangeText={(suburb) => set(i, { suburb })} placeholder="Suburb" accessibilityLabel="Suburb" />
            </View>
            <View style={styles.postcode}>
              <TextField value={r.postcode} onChangeText={(postcode) => set(i, { postcode })} placeholder="Postcode" keyboardType="number-pad" accessibilityLabel="Postcode" />
            </View>
          </View>
          <TextField value={r.notes} onChangeText={(notes) => set(i, { notes })} placeholder="Delivery notes (optional)" accessibilityLabel="Notes" />
        </Card>
      ))}
      <Button variant="secondary" label="Add another parcel" icon={DlIcons.plus} onPress={() => setRows((l) => [...l, blank(day, clientId)])} />
      <Button label={busy ? 'Saving…' : `Save ${rows.filter((r) => r.barcode.trim()).length || ''} parcel${rows.filter((r) => r.barcode.trim()).length === 1 ? '' : 's'}`} onPress={save} disabled={busy || d.sample} />
      {clients.sheet(clientId, setClientId, 'Which client?')}
      {drivers.sheet(driver, setDriver, 'Which driver?')}
    </OwnerScreen>
  );
}

export function ParcelScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const d = useDelivery();
  const p = d.parcels.find((x) => x.id === id) ?? null;
  const [photo, setPhoto] = useState<string | null>(null);
  const [statusSheet, setStatusSheet] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const [address, setAddress] = useState('');
  const [suburb, setSuburb] = useState('');
  const [phone, setPhone] = useState('');
  const [ready, setReady] = useState(false);
  const drivers = useNamePicker(d.drivers.map((x) => ({ id: x.employeeId, name: x.name })), 'No driver');
  const path = p?.proofPhotoPath ?? p?.failedPhotoPath ?? null;

  useEffect(() => {
    if (path) photoUrl(path).then(setPhoto);
  }, [path]);
  // Fill the form once the data has loaded (once only).
  if (!(ready || !p)) {
    setAddress(p.address);
    setSuburb(p.suburb);
    setPhone(p.recipientPhone);
    setReady(true);
  }

  if (!p) {
    return (
      <OwnerScreen>
        <PageHeader title="Parcel" onBack={() => goBack('/delivery/calendar' as Href)} />
        <Text style={st.muted}>{d.loaded ? 'This parcel has been deleted.' : 'Loading…'}</Text>
      </OwnerScreen>
    );
  }
  const when = (iso: string | null) => (iso ? `${shortDay(localParts(iso).date)} ${localParts(iso).time}` : null);
  const update = async (changes: Parameters<typeof updateParcels>[1], text: string) => {
    const err = await updateParcels([p.id], changes);
    setMessage(err ? { text: err, tone: 'error' } : { text, tone: 'ok' });
  };

  return (
    <OwnerScreen>
      <PageHeader title={p.barcode} subtitle={[p.recipientName, p.senderName].filter(Boolean).join(' · ')} onBack={() => goBack('/delivery/calendar' as Href)} right={<StatusTag status={p.status} />} />
      <Message text={message?.text ?? null} tone={message?.tone} />
      <Card title="Journey" icon={DlIcons.route}>
        <Text style={st.body}>Due {shortDay(p.dueOn)}</Text>
        {p.loadedAt ? <Text style={st.body}>Loaded {when(p.loadedAt)}</Text> : null}
        {p.deliveredAt ? <Text style={[st.body, st.ok]}>Delivered {when(p.deliveredAt)}{p.proofName ? ` · ${p.proofName}` : ''}</Text> : null}
        {p.failedAt ? <Text style={[st.body, st.danger]}>Failed {when(p.failedAt)} · {p.failedReason || 'no reason'}</Text> : null}
        {p.returnedAt ? <Text style={st.body}>Returned to the depot {when(p.returnedAt)}</Text> : null}
        {p.smsSentAt ? <Text style={st.muted}>Customer texted {when(p.smsSentAt)}</Text> : null}
        {photo ? <Image source={{ uri: photo }} style={styles.photo} contentFit="cover" accessibilityLabel={p.proofPhotoPath ? 'Proof of delivery' : 'Photo of the failed attempt'} /> : null}
      </Card>
      <Card>
        <ListRow first icon={DlIcons.person} title={drivers.label(p.employeeId)} detail="Driver (tap to change)" onPress={drivers.open} />
        <ListRow icon={DlIcons.box} title={PARCEL_STATUS_LABEL[p.status]} detail="Status (tap to change)" onPress={() => setStatusSheet(true)} />
        <FormField label="Delivery day">
          <DateField label="Delivery day" value={fromDayKey(p.dueOn)} onChange={(x) => update({ dueOn: dayKey(x) }, 'Moved.')} />
        </FormField>
      </Card>
      <Card title="Address">
        <TextField value={address} onChangeText={setAddress} placeholder="Street address" accessibilityLabel="Address" />
        <TextField value={suburb} onChangeText={setSuburb} placeholder="Suburb" accessibilityLabel="Suburb" />
        <TextField value={phone} onChangeText={setPhone} placeholder="Mobile" keyboardType="phone-pad" accessibilityLabel="Phone" />
        {p.notes ? <Text style={st.muted}>Notes: {p.notes}</Text> : null}
        <Button variant="secondary" label="Save address" onPress={() => update({ address, suburb, recipientPhone: phone }, 'Saved.')} disabled={d.sample} />
      </Card>
      {p.status === 'failed' ? <Button label="Re-deliver tomorrow" onPress={() => update({ status: 'arrived', dueOn: addDay(p.dueOn) }, 'Booked for the next day.')} disabled={d.sample} /> : null}
      <Button variant="secondary" label="Delete parcel" onPress={() => setConfirm(true)} disabled={d.sample} />
      {drivers.sheet(p.employeeId, (employeeId) => update({ employeeId }, 'Driver changed.'), 'Which driver?')}
      <OptionSheet
        visible={statusSheet}
        title="Status"
        options={PARCEL_STATUSES.map((s) => PARCEL_STATUS_LABEL[s])}
        value={PARCEL_STATUS_LABEL[p.status]}
        onClose={() => setStatusSheet(false)}
        onSelect={(label) => update({ status: PARCEL_STATUSES.find((s) => PARCEL_STATUS_LABEL[s] === label)! }, 'Status changed.')}
      />
      <ConfirmDialog
        visible={confirm}
        message="Delete this parcel? It won’t count towards revenue or the driver’s drops."
        confirmLabel="Delete"
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          setConfirm(false);
          const err = await deleteParcels([p.id]);
          if (err) return setMessage({ text: err, tone: 'error' });
          router.replace('/delivery/calendar' as Href);
        }}
      />
    </OwnerScreen>
  );
}

const addDay = (k: string) => {
  const [y, m, dd] = k.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, dd + 1)).toISOString().slice(0, 10);
  return next < todayKey() ? todayKey() : next;
};

const styles = StyleSheet.create({
  postcode: { width: 110 },
  photo: { width: '100%', height: 240, borderRadius: Radius.medium, marginTop: 8 },
});
