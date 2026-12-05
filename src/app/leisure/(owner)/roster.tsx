import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KeyboardAvoider, KeyboardAwareScrollView } from '@/components/keyboard/keyboard-aware';
import { FormField, TextField, TimeField } from '@/components/owner/form';
import { Button, Card, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { availabilityFor, useAvailability } from '@/data/availability';
import { useBusiness } from '@/data/business';
import { format12h, formatShortDate, formatWeekday } from '@/data/employee-roster';
import { employeeFullName, isContractor, useEmployees, type Employee } from '@/data/employees';
import { formatMoney } from '@/data/payroll';
import { deleteShift, fromDateKey, saveShift, sortShifts, toDateKey, useShifts, type RosterShift } from '@/data/shifts';
import { toMinutes } from '@/data/time';
import { useSales } from '@/systems/hospitality/data/menu';
import { loadUnavailableDates, staffChoice, useUnavailableDates, type StaffChoice } from '@/systems/hospitality/data/roster';
import { DEFAULT_AREAS, leisureTypeForIndustry } from '@/systems/leisure/constants/leisure-types';
import { Line } from '@/systems/leisure/components/owner/leisure-ui';
import { expectedWeeklyIncome, rosterCost, wagesShare } from '@/systems/leisure/data/sales';

const CALENDAR = { ios: 'calendar', android: 'calendar_month', web: 'calendar_month' } as const;
const LEFT = { ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' } as const;
const RIGHT = { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' } as const;
const PLUS = { ios: 'plus', android: 'add', web: 'add' } as const;
const TICK = { ios: 'checkmark', android: 'check', web: 'check' } as const;
const WARN = { ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' } as const;

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Monday of the week `d` is in. */
const mondayOf = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));

type Draft = { id: string | null; start: string; end: string; employeeId: string | null; area: string; notes: string };

const CHOICE_TEXT: Record<StaffChoice, string> = {
  available: 'Available',
  'day-off': 'Asked for this day off',
  unavailable: 'Not available then',
  'not-set': 'Hasn’t set availability',
};

// The Roster (NexGain Entertainment & Leisure owner): pick a day, see its
// shifts, and add one: the employee, start and end time, the area or role
// (Lanes, Bar, Arcade, Party host, Duty manager...) and notes. Staff who are
// available then are listed first with an "Available" tag; anyone unavailable
// or on a day off is greyed out and warned about if picked. The week's hours
// and estimated wages are shown against what a week usually brings in, so
// over-staffing is easy to spot. Rostered shifts show in each employee's My
// Roster and they're notified (the same shifts as every system).
export default function LeisureRosterScreen() {
  const { date: startDate, from } = useLocalSearchParams<{ date?: string; from?: string }>();
  const business = useBusiness();
  // Contractors can be rostered too (they invoice for the hours).
  const employees = useEmployees().filter((e) => e.status !== 'inactive');
  const shifts = useShifts();
  const sales = useSales();
  const [day, setDay] = useState(() => (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? fromDateKey(startDate) : addDays(new Date(), 0)));
  const [draft, setDraft] = useState<Draft | null>(null);
  const areas = leisureTypeForIndustry(business?.industry)?.areas ?? DEFAULT_AREAS;

  // Staff's "dates I can't work" (fresh each time the page opens).
  useFocusEffect(
    useCallback(() => {
      loadUnavailableDates();
    }, []),
  );

  const key = toDateKey(day);
  const monday = mondayOf(day);
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const weekKeys = new Set(week.map(toDateKey));
  const weekShifts = shifts.filter((s) => weekKeys.has(s.date));
  const todays = sortShifts(shifts.filter((s) => s.date === key));
  const nameOf = (id: string) => {
    const e = employees.find((x) => x.id === id);
    return e ? employeeFullName(e) : 'Former employee';
  };

  const cost = rosterCost(weekShifts, employees);
  const expected = expectedWeeklyIncome(sales, monday);
  const share = expected === null ? null : wagesShare(cost.cost, expected);

  return (
    <OwnerScreen>
      <PageHeader title="Roster" subtitle="Pick a day, then add shifts for your staff." onBack={() => goBack(from === 'dashboard' ? '/leisure/dashboard' : '/leisure/menu')} />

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

      <Card title="This week" icon={OwnerIcons.chart}>
        <Line label="Rostered hours" value={`${cost.hours} h`} />
        <Line label="Estimated wages" value={formatMoney(cost.cost)} />
        <Line label="A usual week brings in" value={expected === null ? '—' : formatMoney(expected)} />
        <Line label="Wages vs usual income" value={share === null ? '—' : `${share}%`} tone={share !== null && share > 35 ? 'warn' : share !== null ? 'good' : undefined} />
        <Text style={styles.muted}>
          {share !== null && share > 35
            ? 'That’s a lot of wages for a usual week. Check you’re not over-staffed on quiet days.'
            : expected === null
              ? 'Once you’ve recorded a few weeks of sales, NexGain compares your wages with what a week usually brings in.'
              : 'Usual income is the average of your last four weeks. Wages are estimated from each person’s pay rate.'}
          {cost.unknownRate > 0 ? ` ${cost.unknownRate} rostered ${cost.unknownRate === 1 ? 'person has' : 'people have'} no pay rate yet, so ${cost.unknownRate === 1 ? 'isn’t' : 'aren’t'} counted.` : ''}
        </Text>
      </Card>

      <Card title={`${formatWeekday(day)} ${formatShortDate(day)}`} icon={CALENDAR}>
        {todays.length === 0 ? (
          <Text style={styles.muted}>No shifts on this day yet.</Text>
        ) : (
          todays.map((s, i) => (
            <Pressable
              key={s.id}
              onPress={() => setDraft({ id: s.id, start: s.start, end: s.end, employeeId: s.employeeIds[0] ?? null, area: s.jobType === 'Shift' ? '' : s.jobType, notes: s.notes })}
              accessibilityRole="button"
              accessibilityLabel={`Shift ${format12h(s.start)} to ${format12h(s.end)}, ${s.employeeIds.map(nameOf).join(', ') || 'no one'}${s.jobType && s.jobType !== 'Shift' ? `, ${s.jobType}` : ''}. Change`}
              style={({ pressed }) => [styles.shift, i > 0 && styles.divider, pressed && styles.pressed]}>
              <View style={styles.flex}>
                <Text style={styles.shiftTime}>
                  {format12h(s.start)} – {format12h(s.end)}
                  {s.jobType && s.jobType !== 'Shift' ? <Text style={styles.area}> · {s.jobType}</Text> : null}
                </Text>
                <Text style={styles.shiftWho}>{s.employeeIds.map(nameOf).join(', ') || 'No one yet'}</Text>
                {s.notes ? <Text style={styles.muted}>{s.notes}</Text> : null}
              </View>
              <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={14} />
            </Pressable>
          ))
        )}
        <Button label="Add shift" icon={PLUS} onPress={() => setDraft({ id: null, start: '10:00', end: '18:00', employeeId: null, area: '', notes: '' })} />
      </Card>

      <ShiftSheet draft={draft} date={day} employees={employees} areas={areas} onClose={() => setDraft(null)} />
    </OwnerScreen>
  );
}

/** Add or change a shift: start, end, who, area / role, notes. */
function ShiftSheet({ draft, date, employees, areas, onClose }: { draft: Draft | null; date: Date; employees: Employee[]; areas: string[]; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={!!draft} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoider>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
          <KeyboardAwareScrollView contentContainerStyle={styles.sheetBody}>
            {draft && <ShiftForm key={draft.id ?? 'new'} initial={draft} date={date} employees={employees} areas={areas} onClose={onClose} />}
          </KeyboardAwareScrollView>
        </View>
      </KeyboardAvoider>
    </Modal>
  );
}

function ShiftForm({ initial, date, employees, areas, onClose }: { initial: Draft; date: Date; employees: Employee[]; areas: string[]; onClose: () => void }) {
  const availability = useAvailability();
  const daysOff = useUnavailableDates();
  const [d, setD] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  // Deleting asks here, in the same pop-up.
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (changes: Partial<Draft>) => setD((x) => ({ ...x, ...changes }));

  const timesOk = toMinutes(d.end) > toMinutes(d.start);
  const times = timesOk ? { start: d.start, end: d.end } : undefined;
  // Everyone, available staff first (then alphabetical).
  const people = employees
    .map((e) => ({ e, choice: staffChoice(e.id, date, times, availability, daysOff) }))
    .sort((a, b) => Number(b.choice === 'available') - Number(a.choice === 'available') || employeeFullName(a.e).localeCompare(employeeFullName(b.e)));
  const picked = people.find((p) => p.e.id === d.employeeId) ?? null;
  const areaChoices = d.area && !areas.includes(d.area) ? [...areas, d.area] : areas;

  /** "9:00 am – 5:00 pm" of an employee's availability that day. */
  const hoursOf = (id: string) => {
    const w = availabilityFor(availability, id);
    const day = w?.[(date.getDay() + 6) % 7];
    return day?.available ? `${format12h(day.start)} – ${format12h(day.end)}` : '';
  };

  function save() {
    if (!timesOk) return setError('The end time must be after the start time.');
    if (!d.employeeId) return setError('Choose who’s working this shift.');
    const shift: Omit<RosterShift, 'id'> & { id?: string } = {
      ...(d.id ? { id: d.id } : {}),
      date: toDateKey(date),
      start: d.start,
      end: d.end,
      employeeIds: [d.employeeId],
      // The area / role is shown as the shift's title in the employee's My Roster.
      jobType: d.area.trim().slice(0, 60) || 'Shift',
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

      <Text style={styles.label}>Area / role</Text>
      <View style={styles.chips}>
        {areaChoices.map((a) => {
          const on = d.area === a;
          return (
            <Pressable key={a} onPress={() => set({ area: on ? '' : a })} accessibilityRole="radio" accessibilityState={{ selected: on }} style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.pressed]}>
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{a}</Text>
            </Pressable>
          );
        })}
      </View>
      <TextField value={areas.includes(d.area) ? '' : d.area} onChangeText={(area) => set({ area })} placeholder="Or type another, e.g. Birthday host" maxLength={60} accessibilityLabel="Area or role" />

      <Text style={styles.label}>Who’s working</Text>
      {people.length === 0 ? (
        <Text style={styles.value}>No staff yet. Add them in More › Employees.</Text>
      ) : (
        people.map(({ e, choice }) => {
          const on = d.employeeId === e.id;
          const free = choice === 'available';
          return (
            <Pressable
              key={e.id}
              onPress={() => set({ employeeId: e.id })}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${employeeFullName(e)}, ${CHOICE_TEXT[choice]}`}
              style={({ pressed }) => [styles.person, !free && styles.personGrey, on && styles.personOn, pressed && styles.pressed]}>
              <View style={[styles.radio, on && styles.radioOn]}>{on && <Icon name={TICK} color={C.onAccent} size={16} />}</View>
              <View style={styles.flex}>
                <Text style={[styles.personName, !free && styles.greyText]}>{employeeFullName(e)}</Text>
                <Text style={styles.muted}>
                  {[e.role, isContractor(e) ? 'Contractor' : null, free ? hoursOf(e.id) : null].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <View style={[styles.tag, free ? styles.tagOn : styles.tagOff]}>
                <Text style={[styles.tagText, free && styles.tagTextOn]}>{CHOICE_TEXT[choice]}</Text>
              </View>
            </Pressable>
          );
        })
      )}
      {picked && picked.choice !== 'available' && (
        <View style={styles.warning} accessibilityRole="alert">
          <Icon name={WARN} color={C.warning} size={16} />
          <Text style={styles.warningText}>
            {employeeFullName(picked.e)}{' '}
            {picked.choice === 'day-off'
              ? 'asked for this day off.'
              : picked.choice === 'not-set'
                ? 'hasn’t set their availability yet.'
                : 'isn’t available at these times.'}{' '}
            You can still roster them; check with them first.
          </Text>
        </View>
      )}

      <FormField label="Notes (optional)">
        <TextField value={d.notes} onChangeText={(notes) => set({ notes })} placeholder="e.g. Open up, check the lanes and the prize counter" multiline maxLength={500} accessibilityLabel="Shift notes" />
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
  area: { color: C.accent, fontSize: 15, fontWeight: '700' },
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
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { minHeight: 40, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, justifyContent: 'center' },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { color: C.text, fontSize: 15, fontWeight: '600' },
  chipTextOn: { color: C.onAccent },
  person: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, minHeight: 60, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  personGrey: { backgroundColor: C.background, opacity: 0.75 },
  personOn: { borderColor: C.accent, backgroundColor: C.accentSoft, opacity: 1 },
  radio: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: C.inputBorder, alignItems: 'center', justifyContent: 'center' },
  radioOn: { backgroundColor: C.accent, borderColor: C.accent },
  personName: { color: C.text, fontSize: 17, fontWeight: '600' },
  greyText: { color: C.textSecondary },
  tag: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: Radius.medium, maxWidth: 130 },
  tagOn: { backgroundColor: C.successSoft },
  tagOff: { backgroundColor: C.border },
  tagText: { color: C.textSecondary, fontSize: 12, fontWeight: '700' },
  tagTextOn: { color: C.success },
  warning: { flexDirection: 'row', gap: Spacing.two, alignItems: 'flex-start', padding: Spacing.three - 4, borderRadius: Radius.medium, backgroundColor: C.warningSoft },
  warningText: { flex: 1, color: C.text, fontSize: 14, lineHeight: 20 },
  confirm: { gap: Spacing.two, padding: Spacing.three - 4, borderRadius: Radius.medium, backgroundColor: C.dangerSoft },
  deleteButton: { alignItems: 'center', paddingVertical: Spacing.three - 4 },
  deleteText: { color: C.danger, fontSize: 16, fontWeight: '600' },
});
