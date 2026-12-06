// NexGain Bookings ONLY: one commission worker (owner). Opened by tapping them
// on "Chair Renters & Commission", or on Employees (commission workers who
// aren't on an ABN). Their split (with Edit), the week's totals, the "who owes
// who" box with Mark as settled (ABN workers), and the week's bookings.
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { CommissionWeekView } from '@/systems/bookings/components/commission-week';
import { FormField, TextField } from '@/systems/bookings/components/owner/form';
import { Badge, Button, Card, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/systems/bookings/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { employeeFullName, useEmployees } from '@/data/employees';
import { useBookingSettings } from '@/systems/bookings/data/bookings';
import { splitText, workerPercentFor } from '@/systems/bookings/data/commission';
import { arrangementOf, isCommission, savePayArrangement, usePayArrangements } from '@/systems/bookings/data/pay-arrangements';

export function CommissionWorkerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const employee = useEmployees().find((e) => e.id === id) ?? null;
  const settings = useBookingSettings();
  const arr = arrangementOf(id, usePayArrangements().list);
  const [editing, setEditing] = useState(false);

  if (!employee || !isCommission(employee)) {
    return (
      <OwnerScreen>
        <PageHeader title="Commission" onBack={() => goBack('/bookings/renters-commission' as never)} />
        <Text style={styles.muted}>{employee ? 'This worker isn’t on commission.' : 'Loading…'}</Text>
      </OwnerScreen>
    );
  }
  const own = arr?.commissionPercent ?? null;
  const pct = workerPercentFor(own, settings?.defaultCommissionPercent);

  return (
    <OwnerScreen>
      <PageHeader
        title={employeeFullName(employee)}
        subtitle={employee.hasAbn === true ? 'Commission · on their own ABN' : employee.hasAbn === false ? 'Commission · employee (payroll)' : 'Commission · ABN not confirmed'}
        onBack={() => goBack('/bookings/renters-commission' as never)}
      />
      <Card title="Commission split" icon={OwnerIcons.percent} right={!editing ? <Button label="Edit" variant="secondary" onPress={() => setEditing(true)} /> : undefined}>
        {editing ? (
          <SplitEditor employeeId={employee.id} own={own} defaultPercent={settings?.defaultCommissionPercent ?? null} onDone={() => setEditing(false)} />
        ) : (
          <View style={styles.row}>
            <Text style={[styles.text, styles.flex]}>{pct == null ? 'Not set' : splitText(pct, employee.firstName || 'them')}</Text>
            <Badge label={own == null ? 'Default' : 'Their own'} tone={own == null ? 'neutral' : 'info'} />
          </View>
        )}
      </Card>
      <CommissionWeekView employee={employee} viewer="owner" />
      <Button label="Open full profile" variant="secondary" onPress={() => router.push({ pathname: '/bookings/employee/[id]', params: { id: employee.id } } as never)} />
    </OwnerScreen>
  );
}

/** The worker's % and the shop's % (always adding up to 100). Blank = the business default. */
export function SplitEditor({ employeeId, own, defaultPercent, onDone }: { employeeId: string; own: number | null; defaultPercent: number | null; onDone: () => void }) {
  const [worker, setWorker] = useState(own == null ? '' : String(own));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = worker.trim() === '' ? null : Number(worker.replace(/[%\s]/g, ''));
  const valid = n === null || (Number.isFinite(n) && n >= 0 && n <= 100);
  const shop = n === null ? (defaultPercent == null ? '' : String(Math.round((100 - defaultPercent) * 100) / 100)) : valid ? String(Math.round((100 - n) * 100) / 100) : '';

  function setShop(t: string) {
    const s = Number(t.replace(/[%\s]/g, ''));
    if (t.trim() === '') return setWorker('');
    if (Number.isFinite(s) && s >= 0 && s <= 100) setWorker(String(Math.round((100 - s) * 100) / 100));
  }

  async function save() {
    if (!valid) return setError('Use a % from 0 to 100. The two must add up to 100%.');
    setBusy(true);
    const e = await savePayArrangement(employeeId, { commissionPercent: n === null ? null : Math.round(n * 100) / 100 });
    setBusy(false);
    if (e) return setError(e);
    onDone();
  }

  return (
    <View style={styles.editor}>
      <View style={styles.pair}>
        <FormField label="Worker %" style={styles.flex}>
          <TextField value={worker} onChangeText={setWorker} keyboardType="decimal-pad" placeholder={defaultPercent == null ? 'e.g. 70' : `${defaultPercent} (default)`} accessibilityLabel="Worker percent" />
        </FormField>
        <FormField label="Shop %" style={styles.flex}>
          <TextField value={shop} onChangeText={setShop} keyboardType="decimal-pad" placeholder="e.g. 30" accessibilityLabel="Shop percent" />
        </FormField>
      </View>
      <Text style={styles.muted}>Leave the worker % blank to use your default split{defaultPercent != null ? ` (${splitText(defaultPercent, 'them')})` : ''}. Bookings already completed keep the split they had.</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.pair}>
        <Button label={busy ? 'Saving…' : 'Save'} onPress={save} disabled={busy} fill />
        <Button label="Cancel" variant="secondary" onPress={onDone} fill />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  text: { color: C.text, fontSize: 16, fontWeight: '600' },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  error: { color: C.danger, fontSize: 14 },
  editor: { gap: Spacing.two },
  pair: { flexDirection: 'row', gap: Spacing.two },
});
