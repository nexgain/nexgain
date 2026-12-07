// NexGain Real Estate agencies (owner): shifts for staff (Group B: salary only,
// casual, trainee). Uses the same shifts as the other systems' rosters (the
// shifts table: only the owner adds, changes or deletes them; each staff member
// sees only their own, on My Schedule in their app, and is notified of changes).
//   StaffShiftsScreen  one staff member's shifts: this week and coming up, past
//                      ones below; "Assign shift".  /realestate/staff-shifts/<employee id>
//   ShiftEditScreen    assign or change one: date, start, end, task, location,
//                      notes; delete.  /realestate/shift/new?employee=<id> or /<shift id>
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { DateField, FormField, TextField, TimeField } from '@/components/owner/form';
import { Button, Card, EmptyState, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { useEmployees } from '@/data/employees';
import { deleteShift, fromDateKey, saveShift, toDateKey, useShifts, type RosterShift } from '@/data/shifts';
import { router } from '@/lib/nav';

import { reStyles as s } from '../components/re-ui';
import { PAY_TYPE_LABEL, useRealEstate } from '../data/realestate';

/** The job type saved on real estate shifts (the roster's job types are for trades). */
export const RE_SHIFT_TYPE = 'Shift';

const niceDay = (k: string) => fromDateKey(k).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
const time12 = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
};
export const shiftTimes = (sh: Pick<RosterShift, 'start' | 'end'>) => `${time12(sh.start)} – ${time12(sh.end)}`;
/** What the shift is for: its task (or the job type for shifts made on a roster). */
export const shiftTask = (sh: RosterShift) => sh.tasks.filter(Boolean).join(', ') || (sh.jobType && sh.jobType !== RE_SHIFT_TYPE ? sh.jobType : 'Shift');

/** A staff member's shifts (pure; tested): today and coming up, then past ones (latest first). */
export function shiftsOf(shifts: RosterShift[], employeeId: string, today: string) {
  const mine = shifts.filter((sh) => sh.employeeIds.includes(employeeId)).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  return { upcoming: mine.filter((sh) => sh.date >= today), past: mine.filter((sh) => sh.date < today).reverse() };
}

export function StaffShiftsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const employees = useEmployees();
  const re = useRealEstate();
  const shifts = useShifts();
  const person = employees.find((e) => e.id === id);
  const agent = re.agents.find((a) => a.employeeId === id);
  const today = toDateKey(new Date());
  if (!person) {
    return (
      <OwnerScreen>
        <PageHeader title="Shifts" onBack={() => goBack('/realestate/agents' as never)} />
        <Text style={s.muted}>This staff member wasn’t found.</Text>
      </OwnerScreen>
    );
  }
  const { upcoming, past } = shiftsOf(shifts, person.id, today);
  const name = `${person.firstName} ${person.lastName}`.trim();

  return (
    <OwnerScreen>
      <PageHeader
        title={name}
        subtitle={[agent ? PAY_TYPE_LABEL[agent.payType] : person.employmentType, person.email].filter(Boolean).join(' · ')}
        onBack={() => goBack('/realestate/agents' as never)}
      />
      <Button label="+ Assign shift" onPress={() => router.push({ pathname: '/realestate/shift/[id]', params: { id: 'new', employee: person.id } } as never)} />
      <Text style={s.section}>Coming up</Text>
      {upcoming.length === 0 ? (
        <EmptyState icon={OwnerIcons.calendar} message={`No shifts booked. Tap “Assign shift” to give ${person.firstName} one.`} />
      ) : (
        <View style={s.listCard}>
          {upcoming.map((sh, i) => (
            <ShiftRow key={sh.id} shift={sh} first={i === 0} today={today} />
          ))}
        </View>
      )}
      {past.length > 0 ? (
        <>
          <Text style={s.section}>Past</Text>
          <View style={s.listCard}>
            {past.slice(0, 20).map((sh, i) => (
              <ShiftRow key={sh.id} shift={sh} first={i === 0} today={today} />
            ))}
          </View>
        </>
      ) : null}
    </OwnerScreen>
  );
}

function ShiftRow({ shift: sh, first, today }: { shift: RosterShift; first: boolean; today: string }) {
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/realestate/shift/[id]', params: { id: sh.id } } as never)}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, !first && s.divider, pressed && s.pressed]}>
      <View style={styles.when}>
        <Text style={styles.day}>{sh.date === today ? 'Today' : niceDay(sh.date)}</Text>
        <Text style={s.small}>{shiftTimes(sh)}</Text>
      </View>
      <View style={s.flex}>
        <Text style={s.title}>{shiftTask(sh)}</Text>
        <Text style={s.small} numberOfLines={2}>
          {[sh.location, sh.notes].filter(Boolean).join(' · ')}
        </Text>
      </View>
    </Pressable>
  );
}

export function ShiftEditScreen() {
  const { id, employee } = useLocalSearchParams<{ id: string; employee?: string }>();
  const shifts = useShifts();
  const existing = shifts.find((sh) => sh.id === id) ?? null;
  if (id !== 'new' && !existing) {
    return (
      <OwnerScreen>
        <PageHeader title="Shift" onBack={() => goBack('/realestate/agents' as never)} />
        <Text style={s.muted}>This shift wasn’t found.</Text>
      </OwnerScreen>
    );
  }
  return <ShiftForm key={existing?.id ?? 'new'} existing={existing} employeeId={existing?.employeeIds[0] ?? employee ?? null} />;
}

function ShiftForm({ existing, employeeId }: { existing: RosterShift | null; employeeId: string | null }) {
  const employees = useEmployees();
  const person = employees.find((e) => e.id === employeeId);
  const [date, setDate] = useState(() => (existing ? fromDateKey(existing.date) : new Date()));
  const [start, setStart] = useState(existing?.start ?? '09:00');
  const [end, setEnd] = useState(existing?.end ?? '17:00');
  const [task, setTask] = useState(existing ? existing.tasks.join(', ') : '');
  const [location, setLocation] = useState(existing?.location ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const back = () => goBack(employeeId ? ({ pathname: '/realestate/staff-shifts/[id]', params: { id: employeeId } } as never) : ('/realestate/agents' as never));

  function save() {
    setError(null);
    if (!employeeId) return setError('Choose who the shift is for (from the Agents page).');
    if (!task.trim()) return setError('Enter what the shift is for, e.g. “Open home at 12 Smith St” or “Office admin”.');
    if (end <= start) return setError('The end time is before the start time.');
    saveShift({
      id: existing?.id,
      date: toDateKey(date),
      start,
      end,
      employeeIds: [employeeId],
      jobType: existing?.jobType ?? RE_SHIFT_TYPE,
      location: location.trim(),
      tasks: [task.trim()],
      notes: notes.trim(),
      jobId: existing?.jobId ?? null,
    });
    back();
  }

  function remove() {
    if (!existing) return;
    setConfirmDelete(false);
    deleteShift(existing.id);
    back();
  }

  return (
    <OwnerScreen>
      <PageHeader title={existing ? 'Shift' : 'Assign shift'} subtitle={person ? `${person.firstName} ${person.lastName}`.trim() : undefined} onBack={back} />
      <Card title="When" icon={OwnerIcons.calendar}>
        <FormField label="Date">
          <DateField label="Date" value={date} onChange={setDate} />
        </FormField>
        <View style={styles.pair}>
          <FormField label="Start" style={s.flex}>
            <TimeField label="Start" value={start} onChange={setStart} />
          </FormField>
          <FormField label="End" style={s.flex}>
            <TimeField label="End" value={end} onChange={setEnd} />
          </FormField>
        </View>
      </Card>
      <Card title="What" icon={OwnerIcons.receipt}>
        <FormField label="Task / description">
          <TextField value={task} onChangeText={setTask} placeholder="e.g. Office admin, open home at 12 Smith St" accessibilityLabel="Task" />
        </FormField>
        <FormField label="Location (optional)">
          <TextField value={location} onChangeText={setLocation} placeholder="e.g. Office, or an address" accessibilityLabel="Location" />
        </FormField>
        <FormField label="Notes (optional)">
          <TextField value={notes} onChangeText={setNotes} multiline placeholder="Anything they need to know" accessibilityLabel="Notes" />
        </FormField>
      </Card>
      {error ? <Text style={s.danger}>{error}</Text> : null}
      <Button label={existing ? 'Save' : 'Assign shift'} onPress={save} />
      {existing ? <Button label="Delete shift" variant="secondary" onPress={() => setConfirmDelete(true)} /> : null}
      <Text style={s.small}>They see it on My Schedule in their app and get a notification.</Text>
      <ConfirmDialog visible={confirmDelete} message="Delete this shift?" confirmLabel="Delete" onConfirm={remove} onCancel={() => setConfirmDelete(false)} />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.three - 4, paddingVertical: Spacing.three - 4 },
  when: { width: 110, gap: 2 },
  day: { color: C.accent, fontSize: 14, fontWeight: '700' },
  pair: { flexDirection: 'row', gap: Spacing.two },
});
