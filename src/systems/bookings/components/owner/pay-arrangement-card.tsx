// NexGain Bookings ONLY: the "Pay arrangement" card on a worker's profile
// (owner side, Pay tab). Only shown for Commission and Chair renter workers.
//   Commission:   their %, employee or contractor on commission (+ full-time /
//                 part-time / casual for an employee), and "Rostered by me" or
//                 "Sets own hours".
//   Chair renter: rent amount and how often (they always set their own hours).
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/systems/bookings/components/owner/form';
import { Badge, Button, Card, OwnerIcons } from '@/systems/bookings/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { formatAbnInput } from '@/components/employee-signup/types';
import { formatAbn, updateEmployee, type Employee } from '@/data/employees';
import { useBookingSettings } from '@/systems/bookings/data/bookings';
import {
  arrangementOf,
  isChairRenter,
  isCommission,
  RENT_PERIOD_LABEL,
  savePayArrangement,
  usePayArrangements,
  type AvailabilityMode,
  type PayArrangement,
  type RentPeriod,
} from '@/systems/bookings/data/pay-arrangements';

export function PayArrangementCard({ employee }: { employee: Employee }) {
  const state = usePayArrangements();
  if (!isCommission(employee) && !isChairRenter(employee)) return null;
  if (!state.loaded) return null;
  if (state.notReady) {
    return (
      <Card title="Pay arrangement" icon={OwnerIcons.money}>
        <Text style={styles.muted}>Pay arrangements aren’t switched on yet (the database update hasn’t been run).</Text>
      </Card>
    );
  }
  const saved = arrangementOf(employee.id, state.list);
  return <Form key={`${employee.id}-${employee.employmentType}-${saved ? 'saved' : 'new'}-${employee.hasAbn ?? 'unset'}`} employee={employee} saved={saved} />;
}

function Option<T extends string>({ value, current, label, onPress }: { value: T; current: T | null; label: string; onPress: (v: T) => void }) {
  const on = value === current;
  return (
    <Pressable onPress={() => onPress(value)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={[styles.chip, on && styles.chipOn]}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

function Form({ employee, saved }: { employee: Employee; saved: PayArrangement | null }) {
  const commission = isCommission(employee);
  const [percent, setPercent] = useState(saved?.commissionPercent?.toString() ?? '');
  // "Working under an ABN?" (saved on the worker): decides payroll and which page they're on.
  const [hasAbn, setHasAbn] = useState<boolean | null>(employee.hasAbn ?? null);
  const [abn, setAbn] = useState(employee.abn ? formatAbn(employee.abn) : '');
  const [basis, setBasis] = useState<'F' | 'P' | 'C' | null>(saved?.commissionBasis ?? null);
  const [mode, setMode] = useState<AvailabilityMode>(saved?.availabilityMode ?? 'rostered');
  const [rent, setRent] = useState(saved?.rentAmount?.toString() ?? '');
  const [period, setPeriod] = useState<RentPeriod | null>(saved?.rentPeriod ?? null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const savedAbn = employee.hasAbn ?? null;
  const defaultPercent = useBookingSettings()?.defaultCommissionPercent ?? null;
  const complete =
    savedAbn !== null &&
    (commission ? (saved?.commissionPercent != null || defaultPercent != null) && (savedAbn || !!saved?.commissionBasis) : saved?.rentAmount != null && !!saved?.rentPeriod);

  /** Saves the ABN answer on the worker (they move to the right page and payroll straight away). */
  async function saveAbn(): Promise<string | null> {
    if (hasAbn === null) return 'Choose Yes or No for “Working under an ABN?”.';
    const digits = abn.replace(/\D/g, '');
    if (hasAbn && digits.length !== 11) return 'An ABN is 11 digits (numbers only).';
    const ok = await updateEmployee(employee.id, hasAbn ? { hasAbn, abn: digits } : { hasAbn });
    return ok ? null : 'Couldn’t save the ABN answer. Please try again.';
  }

  async function save() {
    setMessage(null);
    if (commission) {
      // Blank = the business's default split (Bookings Settings > Commission).
      const p = percent.trim() === '' ? null : Number(percent.replace(/[%\s]/g, ''));
      if (p !== null && (!Number.isFinite(p) || p < 0 || p > 100)) return setMessage({ text: 'The worker’s % is from 0 to 100 (e.g. 70), or leave it blank for your default split.', error: true });
      if (hasAbn === false && !basis) return setMessage({ text: 'Choose full-time, part-time or casual.', error: true });
      setBusy(true);
      const abnError = await saveAbn();
      if (abnError) {
        setBusy(false);
        return setMessage({ text: abnError, error: true });
      }
      const e = await savePayArrangement(employee.id, { commissionPercent: p === null ? null : Math.round(p * 100) / 100, commissionKind: hasAbn ? 'contractor' : 'employee', commissionBasis: hasAbn ? null : basis, availabilityMode: mode });
      setBusy(false);
      setMessage(e ? { text: e, error: true } : { text: 'Saved. New completed bookings use this %. Bookings already completed keep their split.' });
    } else {
      const a = Number(rent.replace(/[$,\s]/g, ''));
      if (!rent.trim() || !Number.isFinite(a) || a < 0) return setMessage({ text: 'Enter the rent amount (e.g. 400).', error: true });
      if (!period) return setMessage({ text: 'Choose how often rent is paid.', error: true });
      setBusy(true);
      const abnError = await saveAbn();
      if (abnError) {
        setBusy(false);
        return setMessage({ text: abnError, error: true });
      }
      const e = await savePayArrangement(employee.id, { rentAmount: Math.round(a * 100) / 100, rentPeriod: period, availabilityMode: 'own_hours' });
      setBusy(false);
      setMessage(e ? { text: e, error: true } : { text: 'Saved.' });
    }
  }

  return (
    <Card title="Pay arrangement" icon={OwnerIcons.money} right={<Badge label={complete ? (commission ? 'Commission' : 'Chair renter') : 'Needs setting up'} tone={complete ? 'info' : 'warning'} />}>
      <Text style={styles.label}>Working under an ABN?</Text>
      <View style={styles.chips}>
        <Option value="yes" current={hasAbn === null ? null : hasAbn ? 'yes' : 'no'} label="Yes" onPress={() => setHasAbn(true)} />
        <Option value="no" current={hasAbn === null ? null : hasAbn ? 'yes' : 'no'} label="No" onPress={() => setHasAbn(false)} />
      </View>
      <Text style={styles.helper}>
        Only choose Yes if this worker has their own ABN and runs their own business. If No, they’ll be added as an employee and paid through payroll with tax and super.
      </Text>
      {savedAbn === null ? <Text style={styles.warn}>Not confirmed yet: {employee.firstName} is left out of payroll until you answer.</Text> : null}
      {hasAbn ? (
        <FormField label="ABN (11 digits)">
          <TextField value={abn} onChangeText={(t) => setAbn(formatAbnInput(t))} keyboardType="number-pad" placeholder="e.g. 51 824 753 556" maxLength={14} accessibilityLabel="ABN" />
        </FormField>
      ) : null}
      {!commission && hasAbn === false ? <Text style={styles.warn}>Chair renters usually need an ABN. They’re still kept out of payroll (they pay you rent).</Text> : null}

      {commission ? (
        <>
          <Text style={styles.muted}>{employee.firstName} keeps this % of each service; the shop gets the rest (tips are always 100% theirs).</Text>
          <FormField label="Worker’s commission %">
            <TextField
              value={percent}
              onChangeText={setPercent}
              keyboardType="decimal-pad"
              placeholder={defaultPercent == null ? 'e.g. 70' : `${defaultPercent} (your default)`}
              accessibilityLabel="Commission percent"
            />
          </FormField>
          <Text style={styles.helper}>Leave blank to use your default split (Bookings Settings › Commission).</Text>

          <Text style={styles.muted}>
            {hasAbn === false
              ? 'Goes through payroll and super, paid their commission share.'
              : hasAbn
                ? 'Not in payroll or super. You pay them their share from Commission Payouts.'
                : ''}
          </Text>
          <Text style={styles.note}>Not sure which applies? Check with your accountant — commission workers can count as employees for super.</Text>

          {hasAbn === false && (
            <>
              <Text style={styles.label}>Full-time, part-time or casual?</Text>
              <View style={styles.chips}>
                <Option value="F" current={basis} label="Full-time" onPress={setBasis} />
                <Option value="P" current={basis} label="Part-time" onPress={setBasis} />
                <Option value="C" current={basis} label="Casual" onPress={setBasis} />
              </View>
            </>
          )}

          <Text style={styles.label}>Hours</Text>
          <View style={styles.chips}>
            <Option value="rostered" current={mode} label="Rostered by me" onPress={setMode} />
            <Option value="own_hours" current={mode} label="Sets own hours" onPress={setMode} />
          </View>
          <Text style={styles.muted}>
            {mode === 'rostered' ? 'Clients can book them when you roster them on.' : 'They set their own available hours in the app, and clients book those.'}
          </Text>
        </>
      ) : (
        <>
          <Text style={styles.muted}>{employee.firstName} pays you rent and keeps everything they earn. Their clients pay them directly, and they set their own hours.</Text>
          <FormField label="Rent amount ($)">
            <TextField value={rent} onChangeText={setRent} keyboardType="decimal-pad" placeholder="e.g. 400" accessibilityLabel="Rent amount" />
          </FormField>
          <Text style={styles.label}>How often</Text>
          <View style={styles.chips}>
            {(Object.keys(RENT_PERIOD_LABEL) as RentPeriod[]).map((p) => (
              <Option key={p} value={p} current={period} label={p === 'daily' ? 'Daily' : p === 'weekly' ? 'Weekly' : 'Monthly'} onPress={setPeriod} />
            ))}
          </View>
          {period === 'daily' ? <Text style={styles.muted}>Charged for each day they’re available to work.</Text> : null}
        </>
      )}

      {message ? <Text style={[styles.message, message.error && styles.error]}>{message.text}</Text> : null}
      <Button label={busy ? 'Saving…' : 'Save'} onPress={save} disabled={busy} />
    </Card>
  );
}

const styles = StyleSheet.create({
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  note: { color: C.textSecondary, fontSize: 13, lineHeight: 18, fontStyle: 'italic' },
  label: { color: C.text, fontSize: 14, fontWeight: '600', marginTop: Spacing.one },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { minHeight: 40, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  chipOn: { backgroundColor: C.accentSoft, borderColor: C.accent },
  chipText: { color: C.text, fontSize: 14, fontWeight: '600' },
  chipTextOn: { color: C.accent },
  message: { color: C.success, fontSize: 14, lineHeight: 20 },
  error: { color: C.danger },
  helper: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  warn: { color: C.warning, fontSize: 13, lineHeight: 18, fontWeight: '600' },
});
