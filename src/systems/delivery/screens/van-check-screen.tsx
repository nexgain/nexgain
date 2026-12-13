// NexGain Delivery & Logistics, driver: the pre-start van check
// (/delivery/van-check). Opens straight after clocking in. Each item (from
// Settings) is OK or a problem with a note; the odometer updates the van's km
// (service reminders). Any problem tells the owner straight away.
import { useState } from 'react';
import { Stack, router, useLocalSearchParams, type Href } from 'expo-router';
import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Button, Card, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Radius } from '@/constants/theme';

import { Choice, DlIcons, dlStyles as st, Message } from '../components/dl-ui';
import { takePhoto, type Photo } from '../components/photo';
import { saveCheck, uploadPhoto, useDelivery } from '../data/delivery';
import { numOrNull } from '../data/numbers';
import type { CheckItem } from '../data/types';

export function VanCheckScreen() {
  const { shift, van } = useLocalSearchParams<{ shift?: string; van?: string }>();
  const d = useDelivery();
  const vanRow = d.vans.find((v) => v.id === van) ?? null;
  const [items, setItems] = useState<CheckItem[]>(() => d.settings.checklist.map((label) => ({ label, ok: true, note: '' })));
  const [odo, setOdo] = useState('');
  const [notes, setNotes] = useState('');
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const problems = items.filter((i) => !i.ok);
  const set = (i: number, changes: Partial<CheckItem>) => setItems((list) => list.map((x, n) => (n === i ? { ...x, ...changes } : x)));
  const done = () => router.replace('/delivery/home' as Href);

  async function submit() {
    const km = numOrNull(odo);
    if (km !== null && vanRow?.odometerKm && km < vanRow.odometerKm - 5) return setError(`That’s less than the last reading (${vanRow.odometerKm.toLocaleString()} km).`);
    if (problems.some((p) => !p.note.trim())) return setError('Say what’s wrong for each problem.');
    setBusy(true);
    setError(null);
    let path: string | null = null;
    if (photo) {
      const up = await uploadPhoto('check', photo);
      if (up.error) {
        setBusy(false);
        return setError(up.error);
      }
      path = up.path;
    }
    const err = await saveCheck({ shiftId: shift || null, vanId: van || null, items, odometerKm: km, notes, photoPath: path });
    setBusy(false);
    if (err) return setError(err);
    done();
  }

  return (
    <OwnerScreen>
      <Stack.Screen options={{ headerShown: false }} />
      <PageHeader title="Pre-start check" subtitle={vanRow ? `${vanRow.name}${vanRow.rego ? ` · ${vanRow.rego}` : ''}` : 'Your van'} />
      <Message text={error} />
      <Card>
        <Text style={st.muted}>Walk around the van and check each item before you drive.</Text>
        {items.map((it, i) => (
          <View key={it.label} style={[styles.item, i > 0 && st.divider]}>
            <Text style={st.title}>{it.label}</Text>
            <Choice
              label={it.label}
              options={[
                { id: 'ok', label: 'OK' },
                { id: 'problem', label: 'Problem' },
              ]}
              value={it.ok ? 'ok' : 'problem'}
              onChange={(v) => set(i, { ok: v === 'ok' })}
            />
            {!it.ok ? <TextField value={it.note} onChangeText={(note) => set(i, { note })} placeholder="What’s wrong?" maxLength={200} accessibilityLabel={`${it.label} problem`} /> : null}
          </View>
        ))}
      </Card>
      <Card>
        <FormField label="Odometer (km)">
          <TextField value={odo} onChangeText={setOdo} keyboardType="number-pad" placeholder={vanRow?.odometerKm ? `Last: ${vanRow.odometerKm.toLocaleString()}` : 'e.g. 118420'} accessibilityLabel="Odometer" />
        </FormField>
        <FormField label="Anything else (optional)">
          <TextField value={notes} onChangeText={setNotes} multiline maxLength={1000} accessibilityLabel="Notes" />
        </FormField>
        {photo ? <Image source={{ uri: photo.uri }} style={styles.photo} contentFit="cover" accessibilityLabel="Your photo" /> : null}
        <Button
          variant="secondary"
          label={photo ? 'Retake photo' : 'Add a photo (optional)'}
          icon={DlIcons.camera}
          onPress={async () => {
            const res = await takePhoto();
            if (res.error) setError(res.error);
            if (res.photo) setPhoto(res.photo);
          }}
        />
      </Card>
      {problems.length ? <Text style={[st.body, st.warn]}>Your boss will be told about {problems.length === 1 ? 'this problem' : `these ${problems.length} problems`} straight away. Don’t drive if it isn’t safe.</Text> : null}
      <Button label={busy ? 'Saving…' : problems.length ? 'Send check' : 'All OK, start driving'} icon={DlIcons.check} onPress={submit} disabled={busy || d.sample} />
      <Button label="Skip for now" variant="secondary" onPress={done} />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  item: { gap: 8, paddingVertical: 10 },
  photo: { width: '100%', height: 200, borderRadius: Radius.medium },
});
