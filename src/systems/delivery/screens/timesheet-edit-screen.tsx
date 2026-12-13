// NexGain Delivery & Logistics, owner: fix or add a shift (/delivery/timesheet/[id], or "new").
// Start / finish date and time, breaks, a note saying why it changed, approve.
// Saving changes the hours Payroll pays (for employees).
import { useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { DateField, FormField, OptionSheet, TextField, TimeField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { localParts, toTimestamp, todayKey } from '@/data/business-time';

import { DlIcons, dlStyles as st, ListRow, Message } from '../components/dl-ui';
import { addShift, approveShifts, deleteShift, editShift, useDelivery } from '../data/delivery';
import { dayKey, fromDayKey } from '../data/numbers';
import { hoursText, workedMinutes } from '../data/shift-logic';
import type { ShiftBreak } from '../data/types';

type BreakDraft = { start: string; end: string };

export function TimesheetEditScreen() {
  const { id, driver } = useLocalSearchParams<{ id: string; driver?: string }>();
  const d = useDelivery();
  const isNew = id === 'new';
  const shift = d.shifts.find((s) => s.id === id) ?? null;
  const [who, setWho] = useState<string>(driver ?? '');
  const [day, setDay] = useState(todayKey());
  const [start, setStart] = useState('06:00');
  const [endDay, setEndDay] = useState(todayKey());
  const [end, setEnd] = useState('14:30');
  const [stillOn, setStillOn] = useState(false);
  const [breaks, setBreaks] = useState<BreakDraft[]>([]);
  const [note, setNote] = useState('');
  const [ready, setReady] = useState(isNew);
  const [sheet, setSheet] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Fill the form once the data has loaded (once only).
  if (!(ready || !shift)) {
    const s = localParts(shift.startedAt);
    setWho(shift.employeeId);
    setDay(s.date);
    setStart(s.time);
    if (shift.endedAt) {
      const e = localParts(shift.endedAt);
      setEndDay(e.date);
      setEnd(e.time);
    } else {
      setEndDay(s.date);
      setStillOn(true);
    }
    setBreaks(shift.breaks.filter((b) => b.end).map((b) => ({ start: localParts(b.start).time, end: localParts(b.end!).time })));
    setNote(shift.editNote);
    setReady(true);
  }

  if (!isNew && !shift) {
    return (
      <OwnerScreen>
        <PageHeader title="Shift" onBack={() => goBack('/delivery/timesheets' as Href)} />
        <Text style={st.muted}>{d.loaded ? 'This shift has been deleted.' : 'Loading…'}</Text>
      </OwnerScreen>
    );
  }

  const startedAt = toTimestamp(day, start);
  const endedAt = stillOn ? null : toTimestamp(endDay, end);
  const breakList: ShiftBreak[] = breaks.map((b) => ({ start: toTimestamp(day, b.start), end: toTimestamp(day, b.end) }));
  const minutes = workedMinutes({ startedAt, endedAt, breaks: breakList });
  const name = d.drivers.find((x) => x.employeeId === who)?.name ?? 'Choose a driver';

  async function save(approve: boolean) {
    if (!who) return setError('Choose the driver.');
    if (endedAt && endedAt <= startedAt) return setError('The finish time is before the start time.');
    if (breakList.some((b) => b.end! <= b.start)) return setError('Each break must finish after it starts.');
    setBusy(true);
    setError(null);
    const err = isNew ? await addShift(who, startedAt, endedAt ?? new Date().toISOString(), breakList, note) : await editShift(id, { startedAt, endedAt, breaks: breakList, editNote: note });
    if (!err && approve && !isNew && endedAt) await approveShifts([id]);
    setBusy(false);
    if (err) return setError(err);
    goBack('/delivery/timesheets' as Href);
  }

  return (
    <OwnerScreen>
      <PageHeader title={isNew ? 'Add a shift' : 'Shift'} subtitle={isNew ? 'For a shift a driver forgot to clock.' : name} onBack={() => goBack('/delivery/timesheets' as Href)} />
      <Message text={error} />
      <Card>
        {isNew ? <ListRow first icon={DlIcons.person} title={name} detail="Driver" onPress={() => setSheet(true)} /> : null}
        <FormField label="Started">
          <DateField label="Start date" value={fromDayKey(day)} onChange={(x) => setDay(dayKey(x))} />
          <TimeField label="Start time" value={start} onChange={setStart} />
        </FormField>
        {stillOn ? (
          <Pressable onPress={() => setStillOn(false)} accessibilityRole="button">
            <Text style={[st.body, st.danger]}>Still clocked in. Tap to set the finish time.</Text>
          </Pressable>
        ) : (
          <FormField label="Finished">
            <DateField label="Finish date" value={fromDayKey(endDay)} onChange={(x) => setEndDay(dayKey(x))} />
            <TimeField label="Finish time" value={end} onChange={setEnd} />
          </FormField>
        )}
      </Card>
      <Card title="Breaks (unpaid)">
        {breaks.map((b, i) => (
          <View key={i} style={st.row}>
            <View style={st.flex}>
              <TimeField label="Break start" value={b.start} onChange={(v) => setBreaks((l) => l.map((x, n) => (n === i ? { ...x, start: v } : x)))} />
            </View>
            <View style={st.flex}>
              <TimeField label="Break end" value={b.end} onChange={(v) => setBreaks((l) => l.map((x, n) => (n === i ? { ...x, end: v } : x)))} />
            </View>
            <Pressable onPress={() => setBreaks((l) => l.filter((_, n) => n !== i))} accessibilityRole="button" accessibilityLabel="Remove break" hitSlop={8}>
              <Text style={st.danger}>Remove</Text>
            </Pressable>
          </View>
        ))}
        <Button variant="secondary" label="Add a break" onPress={() => setBreaks((l) => [...l, { start: '11:00', end: '11:30' }])} />
      </Card>
      <Card>
        <Text style={st.title}>{hoursText(minutes)} worked</Text>
        <FormField label="Why it changed (optional)">
          <TextField value={note} onChangeText={setNote} maxLength={300} placeholder="e.g. Forgot to clock out, finished 3:10pm" accessibilityLabel="Note" />
        </FormField>
      </Card>
      <Button label={busy ? 'Saving…' : isNew ? 'Add shift' : 'Save & approve'} onPress={() => save(!isNew)} disabled={busy || d.sample} />
      {!isNew ? <Button variant="secondary" label="Save without approving" onPress={() => save(false)} disabled={busy || d.sample} /> : null}
      {!isNew ? <Button variant="secondary" label="Delete shift" onPress={() => setConfirm(true)} disabled={busy || d.sample} /> : null}
      <OptionSheet
        visible={sheet}
        title="Which driver?"
        options={d.drivers.map((x) => x.name)}
        value={d.drivers.find((x) => x.employeeId === who)?.name ?? null}
        onClose={() => setSheet(false)}
        onSelect={(n) => setWho(d.drivers.find((x) => x.name === n)?.employeeId ?? '')}
      />
      <ConfirmDialog
        visible={confirm}
        message="Delete this shift? Its hours come off payroll."
        confirmLabel="Delete"
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          setConfirm(false);
          const err = await deleteShift(id);
          if (err) return setError(err);
          router.replace('/delivery/timesheets' as Href);
        }}
      />
    </OwnerScreen>
  );
}
