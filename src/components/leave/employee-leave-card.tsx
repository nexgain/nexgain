// The "Leave" card on an employee's profile (owner side, all five systems),
// next to their pay rate: annual and sick & carer's leave balances, opening
// balances, this person's own rates (blank = the business setting), the shift
// worker switch, "Record leave", and their leave history.
//   Casuals: no paid leave (a note instead). Contractors: no card at all.
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KeyboardAvoider, KeyboardAwareScrollView } from '@/components/keyboard/keyboard-aware';
import { Segmented } from '@/components/owner/invoices-ui';
import { DateField, FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Button, Card, OwnerIcons } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import type { Employee } from '@/data/employees';
import {
  annualRateFor,
  balanceOf,
  bookedHours,
  daysText,
  historyOf,
  hoursText,
  KIND_LABEL,
  leaveDays,
  leaveKindOf,
  sickRateFor,
  STANDARD_WEEK,
  takenByLeave,
  type EmployeeLeaveOverride,
  type LeaveRecord,
} from '@/data/leave/rules';
import {
  cancelLeave,
  holidaysOf,
  recordLeave,
  saveLeaveOverride,
  saveOpeningBalance,
  useLeaveLedger,
  useLeaveOverride,
  useLeaveRecords,
  useLeaveSettings,
} from '@/data/leave/store';
import { router } from '@/lib/nav';
import { systemLink } from '@/components/leave/links';

const TYPE_LABEL = { annual: 'Annual leave', sick: 'Sick & carer’s leave' } as const;
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const pretty = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};
const numOrNull = (t: string) => (t.trim() === '' ? null : Number(t.replace(/[%,\s]/g, '')));
const show = (n: number | null) => (n === null ? '' : String(n));


export function EmployeeLeaveCard({ employee }: { employee: Employee }) {
  const settings = useLeaveSettings();
  const ledger = useLeaveLedger();
  const records = useLeaveRecords();
  const override = useLeaveOverride(employee.id);
  const [recording, setRecording] = useState(false);
  const [editing, setEditing] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const kind = leaveKindOf(employee);
  if (kind === 'none') return null;

  const holidays = new Set(holidaysOf(settings).map((h) => h.date));
  const taken = takenByLeave(ledger);
  const annual = balanceOf(ledger, employee.id, 'annual');
  const sick = balanceOf(ledger, employee.id, 'sick');
  const bookedAnnual = bookedHours(records, ledger, employee.id, 'annual', holidays, taken);
  const bookedSick = bookedHours(records, ledger, employee.id, 'sick', holidays, taken);
  const history = historyOf(ledger, employee.id);
  const upcoming = records.filter(
    (l) => l.employeeId === employee.id && l.status === 'booked' && leaveDays(l, holidays).length * l.hoursPerDay - (taken.get(l.id) ?? 0) > 0,
  );
  const openSettings = () => router.push(systemLink('/leave-settings') as never);

  return (
    <Card title="Leave" icon={OwnerIcons.calendar}>
      {!settings.enabled && (
        <Text style={styles.muted}>
          Leave & Pay Rates aren’t switched on yet, so nothing builds up.{' '}
          <Text style={styles.link} onPress={openSettings} accessibilityRole="link">
            Open Leave & Pay Rates
          </Text>
        </Text>
      )}

      {kind === 'casual' ? (
        <Text style={styles.value}>Casual: no paid leave (casual loading applies instead).</Text>
      ) : (
        <>
          <View style={styles.balances}>
            <Balance label="Annual leave" hours={annual} booked={bookedAnnual} />
            <Balance label="Sick & carer’s leave" hours={sick} booked={bookedSick} />
          </View>
          <Text style={styles.muted}>
            Builds up {annualRateFor(settings, override).toFixed(4)} hrs annual and {sickRateFor(settings, override).toFixed(4)} hrs sick leave per ordinary hour
            {employee.payType === 'salary' ? ` (salary: on ${override.weeklyHours ?? STANDARD_WEEK} hrs a week)` : ''}.
          </Text>
          <Button label="Record leave" icon={OwnerIcons.calendar} onPress={() => setRecording(true)} disabled={!settings.enabled} />
        </>
      )}

      <Pressable onPress={() => setEditing((e) => !e)} accessibilityRole="button" hitSlop={6}>
        <Text style={styles.link}>{editing ? 'Hide' : kind === 'casual' ? 'Penalty rates for this person' : 'Opening balances and this person’s rates'}</Text>
      </Pressable>
      {editing && <LeaveOverrides employee={employee} override={override} casual={kind === 'casual'} annual={ledger.filter((e) => e.employeeId === employee.id && e.type === 'annual' && e.kind === 'opening').reduce((t, e) => t + e.hours, 0)} sick={ledger.filter((e) => e.employeeId === employee.id && e.type === 'sick' && e.kind === 'opening').reduce((t, e) => t + e.hours, 0)} />}

      {upcoming.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.label}>Recorded leave (comes off the balance when paid)</Text>
          {upcoming.map((l) => (
            <UpcomingRow key={l.id} leave={l} hours={leaveDays(l, holidays).length * l.hoursPerDay - (taken.get(l.id) ?? 0)} />
          ))}
        </View>
      )}

      {kind !== 'casual' && (
        <View style={styles.section}>
          <Text style={styles.label}>Leave history</Text>
          {history.length === 0 ? (
            <Text style={styles.muted}>Nothing yet. Leave builds up each time a pay run is marked as paid.</Text>
          ) : (
            (showAll ? history : history.slice(0, 8)).map((e, i) => (
              <View key={e.id} style={[styles.historyRow, i > 0 && styles.divider]}>
                <View style={styles.flex}>
                  <Text style={styles.value}>
                    {KIND_LABEL[e.kind]} · {e.type === 'annual' ? 'Annual' : 'Sick & carer’s'}
                  </Text>
                  <Text style={styles.muted}>
                    {pretty(e.date)}
                    {e.note ? ` · ${e.note}` : ''}
                  </Text>
                </View>
                <View style={styles.right}>
                  <Text style={[styles.amount, e.hours < 0 && styles.minus]}>
                    {e.hours >= 0 ? '+' : '−'}
                    {hoursText(Math.abs(e.hours))}
                  </Text>
                  <Text style={styles.muted}>{hoursText(e.balance)}</Text>
                </View>
              </View>
            ))
          )}
          {history.length > 8 && !showAll && (
            <Pressable onPress={() => setShowAll(true)} accessibilityRole="button" hitSlop={6}>
              <Text style={styles.link}>Show all {history.length}</Text>
            </Pressable>
          )}
        </View>
      )}

      <RecordLeaveSheet
        visible={recording}
        employee={employee}
        available={{ annual: annual - bookedAnnual, sick: sick - bookedSick }}
        allowNegative={settings.allowNegative}
        holidays={holidays}
        onClose={() => setRecording(false)}
      />
    </Card>
  );
}

function Balance({ label, hours, booked }: { label: string; hours: number; booked: number }) {
  return (
    <View style={styles.balance} accessible accessibilityLabel={`${label}: ${hoursText(hours)}, ${daysText(hours)}`}>
      <Text style={styles.balanceLabel}>{label}</Text>
      <Text style={[styles.balanceValue, hours < 0 && styles.minus]}>{hoursText(hours)}</Text>
      <Text style={styles.muted}>{daysText(hours)}</Text>
      {booked > 0 && <Text style={styles.muted}>{hoursText(booked)} recorded, not paid yet</Text>}
    </View>
  );
}

function UpcomingRow({ leave, hours }: { leave: LeaveRecord; hours: number }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <View style={styles.historyRow}>
      <View style={styles.flex}>
        <Text style={styles.value}>{TYPE_LABEL[leave.type]}</Text>
        <Text style={styles.muted}>
          {pretty(leave.startDate)}
          {leave.endDate !== leave.startDate ? ` – ${pretty(leave.endDate)}` : ''} · {hoursText(hours)}
          {leave.note ? ` · ${leave.note}` : ''}
        </Text>
        {error && <Text style={styles.error}>{error}</Text>}
      </View>
      <Pressable onPress={async () => setError(await cancelLeave(leave.id))} accessibilityRole="button" accessibilityLabel="Cancel this leave" hitSlop={6}>
        <Text style={styles.cancel}>Cancel</Text>
      </Pressable>
    </View>
  );
}

/** Opening balances, this person's own rates, shift worker and weekly hours. */
function LeaveOverrides({ employee, override, casual, annual, sick }: { employee: Employee; override: EmployeeLeaveOverride; casual: boolean; annual: number; sick: number }) {
  const [openAnnual, setOpenAnnual] = useState(annual ? String(annual) : '');
  const [openSick, setOpenSick] = useState(sick ? String(sick) : '');
  const [annualRate, setAnnualRate] = useState(show(override.annualRate));
  const [sickRate, setSickRate] = useState(show(override.sickRate));
  const [sat, setSat] = useState(show(override.saturday));
  const [sun, setSun] = useState(show(override.sunday));
  const [ph, setPh] = useState(show(override.publicHoliday));
  const [shiftWorker, setShiftWorker] = useState(override.shiftWorker);
  const [weekly, setWeekly] = useState(show(override.weeklyHours));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  async function save() {
    setMessage(null);
    const values = { openAnnual: numOrNull(openAnnual), openSick: numOrNull(openSick), annualRate: numOrNull(annualRate), sickRate: numOrNull(sickRate), sat: numOrNull(sat), sun: numOrNull(sun), ph: numOrNull(ph), weekly: numOrNull(weekly) };
    const bad = Object.entries(values).find(([, v]) => v !== null && !Number.isFinite(v));
    if (bad) return setMessage({ text: 'Check the numbers (leave a box empty to use the business setting).', error: true });
    if ((values.annualRate ?? 0) > 1 || (values.sickRate ?? 0) > 1) return setMessage({ text: 'Accrual rates are hours of leave per hour worked, e.g. 0.0769231.', error: true });
    if (values.weekly !== null && (values.weekly < 1 || values.weekly > 80)) return setMessage({ text: 'Standard weekly hours must be between 1 and 80.', error: true });
    setBusy(true);
    const problems = [
      await saveLeaveOverride(employee.id, {
        annualRate: values.annualRate,
        sickRate: values.sickRate,
        saturday: values.sat,
        sunday: values.sun,
        publicHoliday: values.ph,
        shiftWorker,
        weeklyHours: values.weekly,
      }),
      ...(casual
        ? []
        : [
            values.openAnnual !== annual ? await saveOpeningBalance(employee.id, 'annual', values.openAnnual ?? 0) : null,
            values.openSick !== sick ? await saveOpeningBalance(employee.id, 'sick', values.openSick ?? 0) : null,
          ]),
    ].filter(Boolean);
    setBusy(false);
    setMessage(problems.length ? { text: problems[0]!, error: true } : { text: 'Saved.' });
  }

  return (
    <View style={styles.overrides}>
      {!casual && (
        <>
          <Text style={styles.label}>Opening balances</Text>
          <Text style={styles.muted}>Leave {employee.firstName || 'they'} had already built up before NexGain (hours).</Text>
          <View style={styles.twoCol}>
            <FormField label="Annual (hrs)" style={styles.flex}>
              <TextField value={openAnnual} onChangeText={setOpenAnnual} placeholder="0" keyboardType="decimal-pad" accessibilityLabel="Annual leave opening balance in hours" />
            </FormField>
            <FormField label="Sick & carer’s (hrs)" style={styles.flex}>
              <TextField value={openSick} onChangeText={setOpenSick} placeholder="0" keyboardType="decimal-pad" accessibilityLabel="Sick leave opening balance in hours" />
            </FormField>
          </View>
          <SwitchRow label="Shift worker (5 weeks annual leave)" value={shiftWorker} onChange={setShiftWorker} />
          <Text style={styles.label}>This person’s accrual rates (optional)</Text>
          <View style={styles.twoCol}>
            <FormField label="Annual (per hour)" style={styles.flex}>
              <TextField value={annualRate} onChangeText={setAnnualRate} placeholder="Business setting" keyboardType="decimal-pad" accessibilityLabel="Annual leave accrual rate for this person" />
            </FormField>
            <FormField label="Sick (per hour)" style={styles.flex}>
              <TextField value={sickRate} onChangeText={setSickRate} placeholder="Business setting" keyboardType="decimal-pad" accessibilityLabel="Sick leave accrual rate for this person" />
            </FormField>
          </View>
          {employee.payType === 'salary' && (
            <FormField label="Standard weekly hours">
              <TextField value={weekly} onChangeText={setWeekly} placeholder={String(STANDARD_WEEK)} keyboardType="decimal-pad" accessibilityLabel="Standard weekly hours" />
            </FormField>
          )}
        </>
      )}
      <Text style={styles.label}>This person’s penalty rates (optional, %)</Text>
      <View style={styles.twoCol}>
        <FormField label="Saturday" style={styles.flex}>
          <TextField value={sat} onChangeText={setSat} placeholder="Business" keyboardType="decimal-pad" accessibilityLabel="Saturday rate for this person, percent" />
        </FormField>
        <FormField label="Sunday" style={styles.flex}>
          <TextField value={sun} onChangeText={setSun} placeholder="Business" keyboardType="decimal-pad" accessibilityLabel="Sunday rate for this person, percent" />
        </FormField>
        <FormField label="Public hol." style={styles.flex}>
          <TextField value={ph} onChangeText={setPh} placeholder="Business" keyboardType="decimal-pad" accessibilityLabel="Public holiday rate for this person, percent" />
        </FormField>
      </View>
      {message && <Text style={message.error ? styles.error : styles.success}>{message.text}</Text>}
      <Button label={busy ? 'Saving…' : 'Save'} variant="secondary" onPress={save} disabled={busy} />
    </View>
  );
}

function RecordLeaveSheet({
  visible,
  employee,
  available,
  allowNegative,
  holidays,
  onClose,
}: {
  visible: boolean;
  employee: Employee;
  available: { annual: number; sick: number };
  allowNegative: boolean;
  holidays: Set<string>;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [type, setType] = useState<'annual' | 'sick'>('annual');
  const [start, setStart] = useState(new Date());
  const [end, setEnd] = useState(new Date());
  const [perDay, setPerDay] = useState('7.6');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startKey = dayKey(start);
  const endKey = dayKey(end < start ? start : end);
  const hoursPerDay = Number(perDay.replace(',', '.'));
  const days = leaveDays({ startDate: startKey, endDate: endKey }, holidays).length;
  const total = Number.isFinite(hoursPerDay) ? days * hoursPerDay : 0;

  async function save() {
    setError(null);
    if (!Number.isFinite(hoursPerDay) || hoursPerDay <= 0 || hoursPerDay > 24) return setError('Hours per day must be between 0 and 24, e.g. 7.6.');
    if (days === 0) return setError('Those dates are all weekends or public holidays. Choose working days.');
    if (!allowNegative && total > available[type] + 0.001) {
      return setError(`${employee.firstName || 'They'} only ${available[type] === 1 ? 'has' : 'have'} ${hoursText(Math.max(0, available[type]))} of ${TYPE_LABEL[type].toLowerCase()} left. (You can allow negative balances in Leave & Pay Rates.)`);
    }
    setBusy(true);
    const problem = await recordLeave({ employeeId: employee.id, type, startDate: startKey, endDate: endKey, hoursPerDay, note });
    setBusy(false);
    if (problem) return setError(problem);
    setNote('');
    onClose();
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoider>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
          <KeyboardAwareScrollView contentContainerStyle={styles.sheetBody}>
            <Text style={styles.sheetTitle}>Record leave</Text>
            <Segmented
              options={[
                { value: 'annual' as const, label: 'Annual' },
                { value: 'sick' as const, label: 'Sick / Carer’s' },
              ]}
              value={type}
              onChange={setType}
            />
            <View style={styles.twoCol}>
              <FormField label="First day" style={styles.flex}>
                <DateField label="First day of leave" value={start} onChange={setStart} />
              </FormField>
              <FormField label="Last day" style={styles.flex}>
                <DateField label="Last day of leave" value={end < start ? start : end} onChange={setEnd} />
              </FormField>
            </View>
            <FormField label="Hours per day">
              <TextField value={perDay} onChangeText={setPerDay} placeholder="7.6" keyboardType="decimal-pad" accessibilityLabel="Hours of leave per day" />
            </FormField>
            <FormField label="Note (optional)">
              <TextField value={note} onChangeText={setNote} placeholder="e.g. Family holiday" maxLength={300} accessibilityLabel="Note" />
            </FormField>
            <Text style={styles.value}>
              {days} working day{days === 1 ? '' : 's'} · {hoursText(total)} ({TYPE_LABEL[type].toLowerCase()})
            </Text>
            <Text style={styles.muted}>Paid in the pay run for those dates at the normal rate, and taken off the balance when that pay run is marked paid. Weekends and public holidays are skipped.</Text>
            {error && (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            )}
            <Button label={busy ? 'Saving…' : 'Record leave'} onPress={save} disabled={busy} />
            <Button label="Cancel" variant="secondary" onPress={onClose} />
          </KeyboardAwareScrollView>
        </View>
      </KeyboardAvoider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 19 },
  value: { color: C.text, fontSize: 15, fontWeight: '600' },
  label: { color: C.text, fontSize: 15, fontWeight: '700' },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  error: { color: C.danger, fontSize: 14, fontWeight: '600' },
  success: { color: C.success, fontSize: 14, fontWeight: '600' },
  cancel: { color: C.danger, fontSize: 14, fontWeight: '700' },
  minus: { color: C.danger },
  balances: { flexDirection: 'row', gap: Spacing.two },
  balance: { flex: 1, gap: 2, padding: Spacing.three - 4, borderRadius: Radius.medium, backgroundColor: C.accentSoft },
  balanceLabel: { color: C.textSecondary, fontSize: 13, fontWeight: '700' },
  balanceValue: { color: C.text, fontSize: 24, fontWeight: '800', fontVariant: ['tabular-nums'] },
  section: { gap: Spacing.one, marginTop: Spacing.two },
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  right: { alignItems: 'flex-end', gap: 2 },
  amount: { color: C.success, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  overrides: { gap: Spacing.two, padding: Spacing.three - 4, borderRadius: Radius.medium, backgroundColor: C.background },
  twoCol: { flexDirection: 'row', gap: Spacing.two },
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: { maxHeight: '90%', borderTopLeftRadius: Radius.large, borderTopRightRadius: Radius.large, backgroundColor: C.background },
  sheetBody: { padding: Spacing.three, gap: Spacing.three - 4 },
  sheetTitle: { color: C.text, fontSize: 20, fontWeight: '700' },
});
