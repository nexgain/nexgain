// NexGain Delivery & Logistics, driver: End of day (/delivery/driver-eod).
// What's still on board or failed (to bring back), scanning returns at the
// depot, a note for the office, then "Finish my run" and clock out.
import { useState } from 'react';
import { Stack, router, type Href } from 'expo-router';
import { Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { todayKey } from '@/data/business-time';
import { useCurrentEmployee } from '@/data/current-employee';

import { DlIcons, dlStyles as st, ListRow, Message, StatusTag, Tile, Tiles } from '../components/dl-ui';
import { clockOut, ensureRun, updateRun, useDelivery } from '../data/delivery';
import { getHere } from '../data/location';
import { myStops } from '../data/stats';

export function DriverEodScreen() {
  const d = useDelivery();
  const me = useCurrentEmployee();
  const today = todayKey();
  const stops = myStops(d, me?.id ?? '', today);
  const back = stops.filter((p) => p.status === 'failed' || p.status === 'loaded' || p.status === 'out');
  const returned = stops.filter((p) => p.status === 'returned');
  const run = d.runs.find((r) => r.employeeId === me?.id && r.runDate === today) ?? null;
  const shift = d.shifts.find((s) => s.employeeId === me?.id && !s.endedAt) ?? null;
  const [notes, setNotes] = useState(run?.eodNotes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(!!run?.eodAt);
  const [busy, setBusy] = useState(false);

  async function finish(andClockOut: boolean) {
    if (!me) return;
    setBusy(true);
    setError(null);
    const r = run ? { id: run.id, error: null } : await ensureRun(me.id, today, shift?.vanId ?? null);
    if (r.error || !r.id) {
      setBusy(false);
      return setError(r.error ?? 'Couldn’t save.');
    }
    const err = await updateRun(r.id, { status: 'done', eodReturned: returned.length, eodNotes: notes, eod: true });
    if (err) {
      setBusy(false);
      return setError(err);
    }
    if (andClockOut && shift) {
      const e2 = await clockOut(shift.id, await getHere());
      if (e2) {
        setBusy(false);
        return setError(e2);
      }
    }
    setBusy(false);
    setDone(true);
    if (andClockOut) router.replace('/delivery/home' as Href);
  }

  return (
    <OwnerScreen>
      <Stack.Screen options={{ headerShown: false }} />
      <PageHeader title="End of day" subtitle="Bring back what you couldn’t deliver." onBack={() => goBack('/delivery/home' as Href)} />
      <Message text={error} />
      {done ? <Message text="Run finished. Thanks!" tone="ok" /> : null}
      <Tiles columns={3}>
        <Tile label="Delivered" value={String(stops.filter((p) => p.status === 'delivered').length)} tone="ok" />
        <Tile label="To bring back" value={String(back.length)} tone={back.length ? 'warn' : undefined} />
        <Tile label="Returned" value={String(returned.length)} />
      </Tiles>
      <Card title="To bring back" icon={DlIcons.box}>
        {back.length === 0 ? (
          <Text style={st.muted}>Nothing to bring back.</Text>
        ) : (
          <View>
            {back.map((p, i) => (
              <ListRow key={p.id} first={i === 0} title={p.barcode} detail={[p.address, p.failedReason].filter(Boolean).join(' · ')} right={<StatusTag status={p.status} />} />
            ))}
          </View>
        )}
        <Button label="Scan returns" icon={DlIcons.scan} onPress={() => router.push({ pathname: '/delivery/scan', params: { mode: 'return' } } as Href)} disabled={back.length === 0} />
      </Card>
      <Card>
        <FormField label="Notes for the office (optional)">
          <TextField value={notes} onChangeText={setNotes} multiline maxLength={1000} placeholder="e.g. 2 parcels for 14 Smith St need a new address" accessibilityLabel="End of day notes" />
        </FormField>
        <Button label={busy ? 'Saving…' : shift ? 'Finish my run & clock out' : 'Finish my run'} icon={DlIcons.check} onPress={() => finish(!!shift)} disabled={busy || d.sample} />
        {shift ? <Button variant="secondary" label="Finish my run (stay clocked in)" onPress={() => finish(false)} disabled={busy || d.sample} /> : null}
      </Card>
    </OwnerScreen>
  );
}
