// NexGain Delivery & Logistics, driver: one stop (/delivery/stop/[id]).
// Every parcel going to the same address is handled together.
//   Delivered: a photo (proof) and who took it / where it was left.
//   Couldn't deliver: a reason (quick picks) and a photo of the door or address.
//   Navigate, call or text the customer.
import { useState } from 'react';
import { Stack, router, useLocalSearchParams, type Href } from 'expo-router';
import { Image } from 'expo-image';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Radius } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { useCurrentEmployee } from '@/data/current-employee';

import { Choice, DlIcons, dlStyles as st, ListRow, Message, Pills, StatusTag } from '../components/dl-ui';
import { takePhoto, type Photo } from '../components/photo';
import { markParcel, uploadPhoto, useDelivery } from '../data/delivery';
import { navigateTo, textCustomer } from './driver-today-screen';

const REASONS = ['Nobody home, no safe place', 'Address not found', 'Business closed', 'Refused by customer', 'Damaged parcel', 'Couldn’t get access', 'Ran out of time'];
const LEFT = ['Handed to customer', 'Front door', 'Side / back door', 'Parcel locker', 'Neighbour', 'Reception'];

export function DriverStopScreen() {
  const { id, action } = useLocalSearchParams<{ id: string; action?: 'delivered' | 'failed' }>();
  const d = useDelivery();
  const me = useCurrentEmployee();
  const business = useBusiness();
  const first = d.parcels.find((p) => p.id === id) ?? null;
  const here = first ? d.parcels.filter((p) => p.employeeId === first.employeeId && p.dueOn === first.dueOn && p.address === first.address && p.suburb === first.suburb) : [];
  const open = here.filter((p) => p.status === 'loaded' || p.status === 'out');
  const [mode, setMode] = useState<'delivered' | 'failed'>(action === 'failed' ? 'failed' : 'delivered');
  // null = every parcel still to do here (until they untick one).
  const [picked, setPicked] = useState<string[] | null>(null);
  const chosen = picked ?? open.map((p) => p.id);
  const [left, setLeft] = useState(LEFT[0]);
  const [name, setName] = useState('');
  const [reason, setReason] = useState(REASONS[0]);
  const [other, setOther] = useState('');
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!first) {
    return (
      <OwnerScreen>
        <Stack.Screen options={{ headerShown: false }} />
        <PageHeader title="Stop" onBack={() => goBack('/delivery/home' as Href)} />
        <Text style={st.muted}>{d.loaded ? 'This parcel isn’t on your run any more.' : 'Loading…'}</Text>
      </OwnerScreen>
    );
  }

  const ids = chosen.filter((x) => open.some((p) => p.id === x));

  async function snap() {
    const res = await takePhoto();
    if (res.error) setError(res.error);
    if (res.photo) setPhoto(res.photo);
  }

  async function submit() {
    if (ids.length === 0) return setError('Choose at least one parcel.');
    if (mode === 'delivered' && !photo && left !== 'Handed to customer') return setError('Take a photo of where you left it.');
    setBusy(true);
    setError(null);
    let path: string | null = null;
    if (photo) {
      const up = await uploadPhoto(mode === 'delivered' ? 'proof' : 'failed', photo);
      if (up.error) {
        setBusy(false);
        return setError(up.error);
      }
      path = up.path;
    }
    const err =
      mode === 'delivered'
        ? await markParcel(ids, { status: 'delivered', proofPhotoPath: path, proofName: [left, name.trim()].filter(Boolean).join(': ') })
        : await markParcel(ids, { status: 'failed', reason: reason === 'Other' ? other : reason, photoPath: path });
    setBusy(false);
    if (err) return setError(err);
    goBack('/delivery/home' as Href);
  }

  return (
    <OwnerScreen>
      <Stack.Screen options={{ headerShown: false }} />
      <PageHeader title={first.address || first.barcode} subtitle={[first.suburb, first.postcode].filter(Boolean).join(' ')} onBack={() => goBack('/delivery/home' as Href)} />
      <Message text={error} />
      <Card>
        <Text style={st.title}>{first.recipientName || 'No name on the parcel'}</Text>
        {first.notes ? <Text style={[st.body, st.warn]}>{first.notes}</Text> : null}
        <View style={st.buttons}>
          <View style={st.flex}>
            <Button fill variant="secondary" label="Navigate" icon={DlIcons.nav} onPress={() => navigateTo(first)} />
          </View>
          {first.recipientPhone ? (
            <View style={st.flex}>
              <Button fill variant="secondary" label="Call" icon={DlIcons.phone} onPress={() => Linking.openURL(`tel:${first.recipientPhone.replace(/[^\d+]/g, '')}`).catch(() => {})} />
            </View>
          ) : null}
          {first.recipientPhone ? (
            <View style={st.flex}>
              <Button fill variant="secondary" label="Text" icon={DlIcons.sms} onPress={() => textCustomer(first, me?.firstName || 'your driver', business?.businessName ?? 'NexGain')} />
            </View>
          ) : null}
        </View>
      </Card>

      <Card title={`Parcels here (${here.length})`} icon={DlIcons.box}>
        <View>
          {here.map((p, i) => {
            const can = open.some((x) => x.id === p.id);
            const on = chosen.includes(p.id);
            return (
              <ListRow
                key={p.id}
                first={i === 0}
                icon={on && can ? DlIcons.check : DlIcons.box}
                title={p.barcode}
                detail={p.senderName || undefined}
                right={<StatusTag status={p.status} />}
                onPress={can ? () => setPicked(on ? chosen.filter((x) => x !== p.id) : [...chosen, p.id]) : undefined}
              />
            );
          })}
        </View>
      </Card>

      {open.length ? (
        <Card>
          <Choice
            label="What happened?"
            options={[
              { id: 'delivered', label: 'Delivered' },
              { id: 'failed', label: 'Couldn’t deliver' },
            ]}
            value={mode}
            onChange={setMode}
          />
          {mode === 'delivered' ? (
            <>
              <FormField label="Where / who">
                <Pills options={LEFT.map((x) => ({ id: x, label: x }))} value={left} onChange={setLeft} />
              </FormField>
              <FormField label="Name (optional)">
                <TextField value={name} onChangeText={setName} placeholder="e.g. Signed by Sam" maxLength={60} accessibilityLabel="Who took it" />
              </FormField>
            </>
          ) : (
            <>
              <FormField label="Why?">
                <Pills options={[...REASONS, 'Other'].map((x) => ({ id: x, label: x }))} value={reason} onChange={setReason} />
              </FormField>
              {reason === 'Other' ? <TextField value={other} onChangeText={setOther} placeholder="What happened?" maxLength={300} accessibilityLabel="Reason" /> : null}
            </>
          )}
          {photo ? <Image source={{ uri: photo.uri }} style={styles.photo} contentFit="cover" accessibilityLabel="Your photo" /> : null}
          <Button variant="secondary" label={photo ? 'Retake photo' : mode === 'delivered' ? 'Take proof photo' : 'Take a photo'} icon={DlIcons.camera} onPress={snap} />
          <Button label={busy ? 'Saving…' : mode === 'delivered' ? `Mark ${ids.length} delivered` : `Mark ${ids.length} not delivered`} onPress={submit} disabled={busy || d.sample} />
        </Card>
      ) : (
        <Text style={st.muted}>Nothing left to do here.</Text>
      )}
      <Button variant="secondary" label="Report a problem (damage, accident…)" icon={DlIcons.shield} onPress={() => router.push({ pathname: '/delivery/report-incident', params: { parcel: first.id } } as Href)} />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  photo: { width: '100%', height: 220, borderRadius: Radius.medium },
});
