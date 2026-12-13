// NexGain Delivery & Logistics: report an incident (drivers, /delivery/report-incident;
// the owner adds one from Incidents). Damaged parcel, accident, injury, theft,
// customer complaint. Photos help with insurance. The owner is told straight away.
import { useState } from 'react';
import { Stack, useLocalSearchParams, type Href } from 'expo-router';
import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Radius } from '@/constants/theme';
import { useCurrentEmployee } from '@/data/current-employee';

import { DlIcons, dlStyles as st, Message, Pills } from '../components/dl-ui';
import { takePhoto, type Photo } from '../components/photo';
import { reportIncident, uploadPhoto, useDelivery } from '../data/delivery';
import { INCIDENT_KIND_LABEL, type IncidentKind } from '../data/types';

export function ReportIncidentScreen() {
  const { parcel } = useLocalSearchParams<{ parcel?: string }>();
  const d = useDelivery();
  const me = useCurrentEmployee();
  const shift = d.shifts.find((s) => s.employeeId === me?.id && !s.endedAt) ?? null;
  const [kind, setKind] = useState<IncidentKind>(parcel ? 'damage' : 'accident');
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const back = me ? '/delivery/home' : '/delivery/incidents';

  async function submit() {
    if (!text.trim()) return setError('Say what happened.');
    setBusy(true);
    setError(null);
    const paths: string[] = [];
    for (const p of photos) {
      const up = await uploadPhoto('incident', p);
      if (up.error) {
        setBusy(false);
        return setError(up.error);
      }
      if (up.path) paths.push(up.path);
    }
    const err = await reportIncident({ kind, description: text, photoPaths: paths, vanId: shift?.vanId ?? null, parcelId: parcel ?? null });
    setBusy(false);
    if (err) return setError(err);
    goBack(back as Href);
  }

  return (
    <OwnerScreen>
      <Stack.Screen options={{ headerShown: false }} />
      <PageHeader title="Report an incident" subtitle={me ? 'Your boss is told straight away.' : undefined} onBack={() => goBack(back as Href)} />
      <Message text={error} />
      <Card>
        <FormField label="What kind?">
          <Pills options={(Object.keys(INCIDENT_KIND_LABEL) as IncidentKind[]).map((k) => ({ id: k, label: INCIDENT_KIND_LABEL[k] }))} value={kind} onChange={setKind} />
        </FormField>
        <FormField label="What happened?">
          <TextField value={text} onChangeText={setText} multiline maxLength={2000} placeholder="Where, when, who was involved, any damage or injuries." accessibilityLabel="What happened" />
        </FormField>
        <View style={st.wrap}>
          {photos.map((p) => (
            <Image key={p.uri} source={{ uri: p.uri }} style={styles.thumb} contentFit="cover" accessibilityLabel="Incident photo" />
          ))}
        </View>
        <Button
          variant="secondary"
          label={photos.length ? 'Add another photo' : 'Add a photo'}
          icon={DlIcons.camera}
          onPress={async () => {
            const res = await takePhoto();
            if (res.error) setError(res.error);
            if (res.photo) setPhotos((list) => [...list, res.photo!].slice(0, 6));
          }}
        />
      </Card>
      <Button label={busy ? 'Sending…' : 'Send report'} onPress={submit} disabled={busy || d.sample} />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  thumb: { width: 96, height: 96, borderRadius: Radius.medium },
});
