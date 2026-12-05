import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KeyboardAvoider, KeyboardAwareScrollView } from '@/components/keyboard/keyboard-aware';
import { FormField, TextField, TimeField } from '@/components/owner/form';
import { Button, Card, EmptyState, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { availabilityFor, useAvailability } from '@/data/availability';
import { format12h, formatShortDate, formatWeekday } from '@/data/employee-roster';
import { employeeFullName, useEmployees } from '@/data/employees';
import { deleteShift, fromDateKey, saveShift, sortShifts, toDateKey, useShifts, type RosterShift } from '@/data/shifts';
import { toMinutes } from '@/data/time';
import { availableStaff, loadUnavailableDates, staffChoice, useUnavailableDates } from '@/systems/hospitality/data/roster';

const CALENDAR = { ios: 'calendar', android: 'calendar_month', web: 'calendar_month' } as const;
const LEFT = { ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' } as const;
const RIGHT = { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' } as const;
const PLUS = { ios: 'plus', android: 'add', web: 'add' } as const;
const TICK = { ios: 'checkmark', android: 'check', web: 'check' } as const;

const addDays = (d: Date, n: number) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
};
/** Monday of the week `d` is in. */
const mondayOf = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));

type Draft = { id: string | null; start: string; end: string; employeeId: string | null; notes: string };

// The Roster (NexGain Hospitality owner): pick a day, see its shifts, and add
// one: start, end, the employee (only staff available that day, and at those
// times if they set times, are offered) and notes. Employees see their shifts
// in their own Roster tab. Opened from More and the Dashboard's Roster quick
// action (the same page). Uses the same shifts and availability as the
// service-based system, kept simple (no job type or location).
export default function HospitalityRosterScreen() {
  const { date: startDate, from } = useLocalSearchParams<{ date?: string; from?: string }>();
  // (Not anyone who deleted their account.)
  const employees = useEmployees().filter((e) => !e.deletedAt);
  const availability = useAvailability();
  const daysOff = useUnavailableDates();
  const shifts = useShifts();
  const [day, setDay] = useState(() => (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? fromDateKey(startDate) : addDays(new Date(), 0)));
  const [draft, setDraft] = useState<Draft | null>(null);

  // Staff's "dates I can't work" (fresh each time the page opens).
  useFocusEffect(
    useCallback(() => {
      loadUnavailableDates();
    }, []),
  );

  const key = toDateKey(day);
  const monday = mondayOf(day);
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const todays = sortShifts(shifts.filter((s) => s.date === key));
  const nameOf = (id: string) => {
    const e = employees.find((x) => x.id === id);
    return e ? employeeFullName(e) : 'Former employee';
  };
  const ids = employees.map((e) => e.id);
  const freeToday = availableStaff(ids, day, undefined, availability, daysOff);
  const notSet = ids.filter((id) => staffChoice(id, day, undefined, availability, daysOff) === 'not-set');

  /** "9:00 am – 5:00 pm" of an employee's availability that day. */
  const hoursOf = (id: string) => {
    const week = availabilityFor(availability, id);
    const d = week?.[(day.getDay() + 6) % 7];
    return d?.available ? `${format12h(d.start)} – ${format12h(d.end)}` : '';
  };

  return (
    <OwnerScreen>
      <PageHeader
        title="Roster"
        subtitle="Pick a day, then add shifts for your staff."
        onBack={() => goBack(from === 'dashboard' ? '/hospitality/dashboard' : '/hospitality/menu')}
      />

      {/* The week: big day buttons, with arrows for the week before and after. */}
      <View style={styles.weekHead}>
        <Pressable onPress={() => setDay(addDays(day, -7))} accessibilityRole="button" accessibilityLabel="Week before" hitSlop={8} style={({ pressed }) => [styles.arrow, pressed && styles.pressed]}>
          <Icon name={LEFT} color={C.accent} size={20} />
        </Pressable>
        <Text style={styles.weekTitle}>
          {formatShortDate(monday, false)} – {formatShortDate(addDays(monday, 6), false)}
        </Text>
        <Pressable onPress={() => setDay(addDays(day, 7))} accessibilityRole="button" accessibilityLabel="Week after" hitSlop={8} style={({ pressed }) => [styles.arrow, pressed && styles.pressed]}>
          <Icon name={RIGHT} color={C.accent} size={20} />
        </Pressable>
      </View>
      <View style={styles.days}>
        {week.map((d) => {
          const k = toDateKey(d);
          const on = k === key;
          const count = shifts.filter((s) => s.date === k).length;
          return (
            <Pressable
              key={k}
              onPress={() => setDay(d)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${formatWeekday(d)} ${formatShortDate(d)}, ${count} shift${count === 1 ? '' : 's'}`}
              style={({ pressed }) => [styles.day, on && styles.dayOn, pressed && styles.pressed]}>
              <Text style={[styles.dayName, on && styles.dayTextOn]}>{formatWeekday(d).slice(0, 3)}</Text>
              <Text style={[styles.dayNum, on && styles.dayTextOn]}>{d.getDate()}</Text>
              <View style={[styles.dot, count > 0 && (on ? styles.dotOn : styles.dotFull)]} />
            </Pressable>
          );
        })}
      </View>

      <Card title={`${formatWeekday(day)} ${formatShortDate(day)}`} icon={CALENDAR}>
        {todays.length === 0 ? (
          <Text style={styles.muted}>No shifts on this day yet.</Text>
        ) : (
          todays.map((s, i) => (
            <Pressable
              key={s.id}
              onPress={() => setDraft({ id: s.id, start: s.start, end: s.end, employeeId: s.employeeIds[0] ?? null, notes: s.notes })}
              accessibilityRole="button"
              accessibilityLabel={`Shift ${format12h(s.start)} to ${format12h(s.end)}, ${s.employeeIds.map(nameOf).join(', ') || 'no one'}. Change`}
              style={({ pressed }) => [styles.shift, i > 0 && styles.divider, pressed && styles.pressed]}>
              <View style={styles.flex}>
                <Text style={styles.shiftTime}>
                  {format12h(s.start)} – {format12h(s.end)}
                </Text>
                <Text style={styles.shiftWho}>{s.employeeIds.map(nameOf).join(', ') || 'No one yet'}</Text>
                {s.notes ? <Text style={styles.muted}>{s.notes}</Text> : null}
              </View>
              <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={14} />
            </Pressable>
          ))
        )}
        <Button label="Add shift" icon={PLUS} onPress={() => setDraft({ id: null, start: '09:00', end: '17:00', employeeId: null, notes: '' })} />
      </Card>

      <Card title="Available on this day">
        {employees.length === 0 ? (
          <Text style={styles.muted}>No staff yet. Add them in More › Employees.</Text>
        ) : freeToday.length === 0 ? (
          <Text style={styles.value}>No staff are available on this day.</Text>
        ) : (
          freeToday.map((id) => (
            <Text key={id} style={styles.value}>
              {nameOf(id)} <Text style={styles.muted}>· {hoursOf(id)}</Text>
            </Text>
          ))
        )}
        {notSet.length > 0 && (
          <Text style={styles.muted}>
            {notSet.length === 1 ? `${nameOf(notSet[0])} hasn’t` : `${notSet.length} staff haven’t`} set their availability yet, so they can’t be rostered. They set it in
            their app under Availability.
          </Text>
        )}
      </Card>

      <ShiftSheet
        draft={draft}
        date={day}
        employees={employees.map((e) => ({ id: e.id, name: employeeFullName(e) }))}
        onClose={() => setDraft(null)}
      />
    </OwnerScreen>
  );
}

/** Add or change a shift: start, end, who (only staff available then), notes. */
function ShiftSheet({ draft, date, employees, onClose }: { draft: Draft | null; date: Date; employees: { id: string; name: string }[]; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={!!draft} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoider>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
          <KeyboardAwareScrollView contentContainerStyle={styles.sheetBody}>
            {draft && <ShiftForm key={draft.id ?? 'new'} initial={draft} date={date} employees={employees} onClose={onClose} />}
          </KeyboardAwareScrollView>
        </View>
      </KeyboardAvoider>
    </Modal>
  );
}

function ShiftForm({ initial, date, employees, onClose }: { initial: Draft; date: Date; employees: { id: string; name: string }[]; onClose: () => void }) {
  const availability = useAvailability();
  const daysOff = useUnavailableDates();
  const [d, setD] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  // Deleting asks here, in the same pop-up.
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (changes: Partial<Draft>) => setD((x) => ({ ...x, ...changes }));

  const ids = employees.map((e) => e.id);
  const timesOk = toMinutes(d.end) > toMinutes(d.start);
  const dayFree = availableStaff(ids, date, undefined, availability, daysOff);
  const free = timesOk ? availableStaff(ids, date, { start: d.start, end: d.end }, availability, daysOff) : dayFree;
  // Changing a shift: its employee stays on the list.
  const offered = initial.employeeId && !free.includes(initial.employeeId) ? [...free, initial.employeeId] : free;

  function save() {
    if (!timesOk) return setError('The end time must be after the start time.');
    if (!d.employeeId) return setError('Choose who’s working this shift.');
    const shift: Omit<RosterShift, 'id'> & { id?: string } = {
      ...(d.id ? { id: d.id } : {}),
      date: toDateKey(date),
      start: d.start,
      end: d.end,
      employeeIds: [d.employeeId],
      // Kept simple for hospitality: no job type, location or tasks.
      jobType: 'Shift',
      location: '',
      tasks: [],
      notes: d.notes.trim().slice(0, 500),
      jobId: null,
    };
    saveShift(shift);
    onClose();
  }

  return (
    <>
      <Text style={styles.sheetTitle}>{d.id ? 'Change shift' : 'Add shift'}</Text>
      <Text style={styles.muted}>
        {formatWeekday(date)} {formatShortDate(date)}
      </Text>
      <View style={styles.twoCol}>
        <FormField label="Start" style={styles.flex}>
          <TimeField label="Start time" value={d.start} onChange={(start) => set({ start })} hasError={!timesOk} />
        </FormField>
        <FormField label="End" style={styles.flex}>
          <TimeField label="End time" value={d.end} onChange={(end) => set({ end })} hasError={!timesOk} />
        </FormField>
      </View>

      <Text style={styles.label}>Who’s working</Text>
      {dayFree.length === 0 && !initial.employeeId ? (
        <View style={styles.none}>
          <EmptyState icon={CALENDAR} message="No staff are available on this day." />
        </View>
      ) : offered.length === 0 ? (
        <Text style={styles.value}>No one is available for these times. Try different start and end times.</Text>
      ) : (
        offered.map((id) => {
          const on = d.employeeId === id;
          const name = employees.find((e) => e.id === id)?.name ?? 'Employee';
          return (
            <Pressable
              key={id}
              onPress={() => set({ employeeId: id })}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={name}
              style={({ pressed }) => [styles.person, on && styles.personOn, pressed && styles.pressed]}>
              <View style={[styles.radio, on && styles.radioOn]}>{on && <Icon name={TICK} color={C.onAccent} size={16} />}</View>
              <Text style={styles.personName}>{name}</Text>
            </Pressable>
          );
        })
      )}

      <FormField label="Notes (optional)">
        <TextField value={d.notes} onChangeText={(notes) => set({ notes })} placeholder="e.g. Open the café, set up the coffee machine" multiline maxLength={500} accessibilityLabel="Shift notes" />
      </FormField>

      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      <Button label="Save shift" onPress={save} />
      <Button label="Cancel" variant="secondary" onPress={onClose} />
      {d.id &&
        (confirmDelete ? (
          <View style={styles.confirm}>
            <Text style={styles.value}>Delete this shift? The employee will be told.</Text>
            <Button
              label="Yes, delete it"
              onPress={() => {
                deleteShift(d.id!);
                onClose();
              }}
            />
            <Button label="Keep it" variant="secondary" onPress={() => setConfirmDelete(false)} />
          </View>
        ) : (
          <Pressable onPress={() => setConfirmDelete(true)} accessibilityRole="button" style={styles.deleteButton} hitSlop={6}>
            <Text style={styles.deleteText}>Delete shift</Text>
          </Pressable>
        ))}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  pressed: { opacity: 0.7 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  value: { color: C.text, fontSize: 16, lineHeight: 24 },
  label: { color: C.text, fontSize: 15, fontWeight: '600' },
  error: { color: C.danger, fontSize: 15, fontWeight: '600' },
  weekHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  weekTitle: { color: C.text, fontSize: 17, fontWeight: '700' },
  arrow: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accentSoft },
  days: { flexDirection: 'row', gap: 6 },
  day: {
    flex: 1,
    minHeight: 72,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  dayOn: { backgroundColor: C.accent, borderColor: C.accent },
  dayName: { color: C.textSecondary, fontSize: 13, fontWeight: '600' },
  dayNum: { color: C.text, fontSize: 20, fontWeight: '800' },
  dayTextOn: { color: C.onAccent },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'transparent' },
  dotFull: { backgroundColor: C.accent },
  dotOn: { backgroundColor: C.onAccent },
  shift: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two + 2, minHeight: 64 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  shiftTime: { color: C.text, fontSize: 17, fontWeight: '700' },
  shiftWho: { color: C.text, fontSize: 16 },
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: { maxHeight: '90%', borderTopLeftRadius: Radius.large, borderTopRightRadius: Radius.large, backgroundColor: C.background },
  sheetBody: { padding: Spacing.three, gap: Spacing.three - 4 },
  sheetTitle: { color: C.text, fontSize: 20, fontWeight: '700' },
  twoCol: { flexDirection: 'row', gap: Spacing.three - 4 },
  none: { paddingVertical: Spacing.one },
  person: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, minHeight: 56, paddingHorizontal: Spacing.three, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  personOn: { borderColor: C.accent, backgroundColor: C.accentSoft },
  radio: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: C.inputBorder, alignItems: 'center', justifyContent: 'center' },
  radioOn: { backgroundColor: C.accent, borderColor: C.accent },
  personName: { color: C.text, fontSize: 17, fontWeight: '600', flex: 1 },
  confirm: { gap: Spacing.two, padding: Spacing.three - 4, borderRadius: Radius.medium, backgroundColor: C.dangerSoft },
  deleteButton: { alignItems: 'center', paddingVertical: Spacing.three - 4 },
  deleteText: { color: C.danger, fontSize: 16, fontWeight: '600' },
});
