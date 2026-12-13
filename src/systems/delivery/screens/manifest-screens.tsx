// NexGain Delivery & Logistics, owner:
//   ManifestsScreen (/delivery/manifests): import a client's manifest (CSV
//     file, or paste it), check what was found, choose the client and day, import.
//     Below: past manifests and how many of their parcels were delivered.
//   InboundScreen (/delivery/inbound/[id] or "new"): a delivery expected at the
//     depot (client, day, time, parcel count, reference), Expected -> Arrived.
import { useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { DateField, FormField, OptionSheet, TextField } from '@/components/owner/form';
import { Button, Card, EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { todayKey } from '@/data/business-time';

import { Choice, DlIcons, dlStyles as st, ListRow, Message, SampleBanner, Section } from '../components/dl-ui';
import { parseManifestCsv } from '../data/csv';
import { addParcels, deleteInbound, saveInbound, useDelivery } from '../data/delivery';
import { dayKey, fromDayKey, numOrNull, shortDay } from '../data/numbers';
import type { InboundStatus } from '../data/types';

/** Reads a picked file's text (phones and web). */
export async function pickCsvText(): Promise<{ text: string | null; name: string; error: string | null }> {
  try {
    const res = await DocumentPicker.getDocumentAsync({ type: ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'text/plain', '*/*'], copyToCacheDirectory: true });
    if (res.canceled) return { text: null, name: '', error: null };
    const asset = res.assets[0];
    if ((asset.size ?? 0) > 10_000_000) return { text: null, name: asset.name, error: 'That file is too big (10 MB max).' };
    const text = await (await fetch(asset.uri)).text();
    return { text, name: asset.name, error: null };
  } catch {
    return { text: null, name: '', error: 'Couldn’t read that file. Save it as CSV and try again.' };
  }
}

export function ManifestsScreen() {
  const params = useLocalSearchParams<{ day?: string }>();
  const d = useDelivery();
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [day, setDay] = useState(params.day || todayKey());
  const [clientId, setClientId] = useState<string | null>(d.clients[0]?.id ?? null);
  const [sheet, setSheet] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const [busy, setBusy] = useState(false);
  const parsed = text.trim() ? parseManifestCsv(text) : null;
  const client = d.clients.find((c) => c.id === clientId) ?? null;

  async function doImport() {
    if (!parsed || parsed.rows.length === 0) return;
    setBusy(true);
    const res = await addParcels(
      parsed.rows.map((r) => ({ ...r, dueOn: day, clientId })),
      { name: fileName || `${client?.name ?? 'Manifest'} ${day}`, clientId, date: day, source: 'csv' },
    );
    setBusy(false);
    if (res.error) return setMessage({ text: res.error, tone: 'error' });
    const dupes = parsed.rows.length - res.added;
    setMessage({ text: `${res.added} parcel${res.added === 1 ? '' : 's'} added for ${shortDay(day)}${dupes ? ` (${dupes} were already there)` : ''}.`, tone: 'ok' });
    setText('');
    setFileName('');
  }

  return (
    <OwnerScreen>
      <PageHeader title="Manifests" subtitle="Bring in a client’s parcel list (CSV)." onBack={() => goBack('/delivery/calendar' as Href)} />
      {d.sample ? <SampleBanner /> : null}
      <Message text={message?.text ?? null} tone={message?.tone} />
      <Card title="Import a manifest" icon={DlIcons.upload}>
        <Text style={st.muted}>Needs a barcode / tracking column. Name, phone, address, suburb, postcode and notes are picked up when they’re there.</Text>
        <Button
          variant="secondary"
          label={fileName ? `File: ${fileName}` : 'Choose a CSV file'}
          icon={DlIcons.doc}
          onPress={async () => {
            const res = await pickCsvText();
            if (res.error) setMessage({ text: res.error, tone: 'error' });
            if (res.text !== null) {
              setText(res.text);
              setFileName(res.name);
            }
          }}
        />
        <FormField label="Or paste it here">
          <TextField value={text} onChangeText={(t) => (setText(t), setFileName(''))} multiline placeholder={'barcode,name,phone,address,suburb,postcode\nNG100001AU,Sam Lee,0400 111 222,12 Smith St,Carindale,4152'} accessibilityLabel="Manifest CSV" />
        </FormField>
        {parsed ? (
          parsed.error ? (
            <Message text={parsed.error} />
          ) : (
            <>
              <Message text={`Found ${parsed.rows.length} parcel${parsed.rows.length === 1 ? '' : 's'}${parsed.skipped ? ` (${parsed.skipped} rows skipped: no barcode or a repeat)` : ''}.`} tone="info" />
              {parsed.rows.slice(0, 3).map((r) => (
                <Text key={r.barcode} style={st.small}>
                  {r.barcode} · {[r.recipientName, r.address, r.suburb].filter(Boolean).join(', ') || 'no address'}
                </Text>
              ))}
              <FormField label="Delivery day">
                <DateField label="Delivery day" value={fromDayKey(day)} onChange={(x) => setDay(dayKey(x))} />
              </FormField>
              <ListRow first icon={DlIcons.doc} title={client?.name ?? 'No client'} detail="Client (sets the rate per drop)" onPress={() => setSheet(true)} />
              <Button label={busy ? 'Importing…' : `Import ${parsed.rows.length} parcels`} onPress={doImport} disabled={busy || d.sample} />
            </>
          )
        ) : null}
      </Card>

      <Section title="Past manifests" />
      <Card>
        {d.manifests.length === 0 ? (
          <EmptyState icon={DlIcons.doc} message="No manifests yet." />
        ) : (
          <View>
            {d.manifests.slice(0, 50).map((m, i) => {
              const list = d.parcels.filter((p) => p.manifestId === m.id);
              const done = list.filter((p) => p.status === 'delivered').length;
              return (
                <ListRow
                  key={m.id}
                  first={i === 0}
                  icon={DlIcons.doc}
                  title={m.name || 'Manifest'}
                  detail={`${shortDay(m.manifestDate)} · ${d.clients.find((c) => c.id === m.clientId)?.name ?? 'No client'} · ${done}/${list.length} delivered`}
                />
              );
            })}
          </View>
        )}
      </Card>
      <OptionSheet visible={sheet} title="Which client?" options={['No client', ...d.clients.map((c) => c.name)]} value={client?.name ?? 'No client'} onClose={() => setSheet(false)} onSelect={(n) => setClientId(d.clients.find((c) => c.name === n)?.id ?? null)} />
    </OwnerScreen>
  );
}

export function InboundScreen() {
  const { id, day } = useLocalSearchParams<{ id: string; day?: string }>();
  const d = useDelivery();
  const isNew = id === 'new';
  const existing = d.inbound.find((x) => x.id === id) ?? null;
  const [clientId, setClientId] = useState<string | null>(d.clients[0]?.id ?? null);
  const [expectedOn, setExpectedOn] = useState(day || todayKey());
  const [time, setTime] = useState('');
  const [reference, setReference] = useState('');
  const [count, setCount] = useState('');
  const [status, setStatus] = useState<InboundStatus>('expected');
  const [notes, setNotes] = useState('');
  const [ready, setReady] = useState(isNew);
  const [sheet, setSheet] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fill the form once the data has loaded (once only).
  if (!(ready || !existing)) {
    setClientId(existing.clientId);
    setExpectedOn(existing.expectedOn);
    setTime(existing.expectedTime);
    setReference(existing.reference);
    setCount(String(existing.parcelCount));
    setStatus(existing.status);
    setNotes(existing.notes);
    setReady(true);
  }

  const client = d.clients.find((c) => c.id === clientId) ?? null;
  async function save() {
    const err = await saveInbound({ id: isNew ? undefined : id, clientId, expectedOn, expectedTime: time, reference, parcelCount: numOrNull(count) ?? 0, status, notes });
    if (err) return setError(err);
    goBack('/delivery/calendar' as Href);
  }

  return (
    <OwnerScreen>
      <PageHeader title={isNew ? 'Expected delivery' : 'Inbound delivery'} subtitle="Parcels arriving at the depot." onBack={() => goBack('/delivery/calendar' as Href)} />
      <Message text={error} />
      <Card>
        <ListRow first icon={DlIcons.doc} title={client?.name ?? 'No client'} detail="From (tap to change)" onPress={() => setSheet(true)} />
        <FormField label="Expected on">
          <DateField label="Expected on" value={fromDayKey(expectedOn)} onChange={(x) => setExpectedOn(dayKey(x))} />
        </FormField>
        <FormField label="Time (optional)">
          <TextField value={time} onChangeText={setTime} placeholder="e.g. 05:30" maxLength={20} accessibilityLabel="Expected time" />
        </FormField>
        <FormField label="How many parcels">
          <TextField value={count} onChangeText={setCount} keyboardType="number-pad" placeholder="e.g. 120" accessibilityLabel="Parcel count" />
        </FormField>
        <FormField label="Reference (optional)">
          <TextField value={reference} onChangeText={setReference} maxLength={80} placeholder="e.g. consignment or run number" accessibilityLabel="Reference" />
        </FormField>
        <FormField label="Status">
          <Choice
            label="Status"
            options={[
              { id: 'expected', label: 'Expected' },
              { id: 'arrived', label: 'Arrived' },
              { id: 'cancelled', label: 'Cancelled' },
            ]}
            value={status}
            onChange={setStatus}
          />
        </FormField>
        <FormField label="Notes">
          <TextField value={notes} onChangeText={setNotes} multiline maxLength={1000} accessibilityLabel="Notes" />
        </FormField>
      </Card>
      <Button label="Save" onPress={save} disabled={d.sample} />
      {!isNew ? <Button variant="secondary" label="Delete" onPress={() => setConfirm(true)} disabled={d.sample} /> : null}
      <OptionSheet visible={sheet} title="From which client?" options={['No client', ...d.clients.map((c) => c.name)]} value={client?.name ?? 'No client'} onClose={() => setSheet(false)} onSelect={(n) => setClientId(d.clients.find((c) => c.name === n)?.id ?? null)} />
      <ConfirmDialog
        visible={confirm}
        message="Delete this expected delivery?"
        confirmLabel="Delete"
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          setConfirm(false);
          const err = await deleteInbound(id);
          if (err) return setError(err);
          router.replace('/delivery/calendar' as Href);
        }}
      />
    </OwnerScreen>
  );
}
