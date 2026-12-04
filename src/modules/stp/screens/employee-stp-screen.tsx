// An employee's STP details (Australia only): the answers from their TFN
// declaration that go to the ATO with each pay run.
//   Owner:    /stp/employee/[id]  (the Fix buttons and the employee's profile).
//             Also records when and why someone left.
//   Employee: /tax-details        (their own details, from Payslips).
// The TFN itself is only ever typed in by the employee and shown as the last 3
// digits (owners must pass two-step login to see even that). Contractors
// aren't reported, so they never see this.
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { EmployeeScreen } from '@/components/employee/ui';
import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Badge, Button, Card, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { useCurrentEmployee } from '@/data/current-employee';
import { saveMyTfn, revealTfn } from '@/data/employee-super';
import { updateEmployee, useEmployees, type Employee } from '@/data/employees';
import { AU_STATES } from '@/data/leave/public-holidays';
import { systemLink } from '@/components/leave/links';

import { CESSATION_LABEL, RESIDENCY_LABEL, TFN_EXEMPTION_LABEL, type CessationReason, type Residency, type TfnExemption } from '../shared';
import { emptyEmployeeStp, isStpBusiness, isStpEmployee, loadMyStp, loadStp, missingStpDetails, saveEmployeeStp, useStp, type EmployeeStp } from '../store';
import { MfaGate } from '../components/mfa-gate';
import { Choice, Note, stpStyles as s } from '../components/ui';

/** "DD/MM/YYYY" <-> "YYYY-MM-DD" */
const toShown = (key: string | null) => (key ? key.slice(0, 10).split('-').reverse().join('/') : '');
function toKey(shown: string): string | null | 'bad' {
  const t = shown.trim();
  if (!t) return null;
  const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return 'bad';
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  if (date.getMonth() !== mo - 1 || date.getDate() !== d || y < 1900) return 'bad';
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function OwnerEmployeeStpScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const employee = useEmployees().find((e) => e.id === id) ?? null;
  const stp = useStp();
  useEffect(() => {
    loadStp();
  }, []);
  return (
    <OwnerScreen>
      <PageHeader title="STP details" subtitle={employee ? `${employee.firstName} ${employee.lastName}`.trim() : undefined} onBack={() => goBack(systemLink('/stp') as never)} />
      {employee && stp.loaded ? <StpForm key={employee.id} employee={employee} owner /> : <Text style={s.muted}>Loading…</Text>}
    </OwnerScreen>
  );
}

export function MyTaxDetailsScreen() {
  const me = useCurrentEmployee();
  const stp = useStp();
  useEffect(() => {
    if (me?.id) loadMyStp(me.id);
  }, [me?.id]);
  return <EmployeeScreen>{me && stp.loaded ? <StpForm key={me.id} employee={me} owner={false} /> : <Text style={s.muted}>Loading…</Text>}</EmployeeScreen>;
}

function StpForm({ employee, owner }: { employee: Employee; owner: boolean }) {
  const business = useBusiness();
  const stp = useStp();
  const saved = stp.employees.find((r) => r.employeeId === employee.id);
  const [d, setD] = useState<EmployeeStp>(saved ?? emptyEmployeeStp(employee));
  const [dob, setDob] = useState(toShown(employee.dateOfBirth));
  const [start, setStart] = useState(toShown(employee.startDate));
  const [end, setEnd] = useState(toShown(saved?.endDate ?? null));
  const [tft, setTft] = useState(employee.taxFreeThreshold);
  const [tfn, setTfn] = useState('');
  const [shownTfn, setShownTfn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const set = (changes: Partial<EmployeeStp>) => setD((x) => ({ ...x, ...changes }));

  if (business && !isStpBusiness(business)) return <Note>Single Touch Payroll is only for Australian businesses.</Note>;
  if (!isStpEmployee(employee)) return <Note>Contractors aren’t reported to the ATO through payroll: they’re paid by invoice.</Note>;

  const missing = missingStpDetails(employee, saved);
  const salaried = employee.employmentType === 'Salary';

  async function save() {
    setMessage(null);
    const dobKey = toKey(dob);
    const startKey = toKey(start);
    const endKey = toKey(end);
    if (dobKey === 'bad' || startKey === 'bad' || endKey === 'bad') return setMessage({ text: 'Type dates as DD/MM/YYYY.', error: true });
    if (d.postcode && !/^\d{4}$/.test(d.postcode.trim())) return setMessage({ text: 'The postcode is 4 digits.', error: true });
    if (owner && endKey && !d.cessationReason) return setMessage({ text: 'Choose why they left.', error: true });
    const digits = tfn.replace(/\D/g, '');
    if (!owner && digits && digits.length !== 9 && digits.length !== 8) return setMessage({ text: 'A TFN is 8 or 9 digits.', error: true });
    setBusy(true);
    let e = await saveEmployeeStp({ ...d, endDate: owner ? endKey : d.endDate, declaredAt: owner ? d.declaredAt : new Date().toISOString() }, { dateOfBirth: dobKey });
    if (!e && tft !== employee.taxFreeThreshold) e = (await updateEmployee(employee.id, { taxFreeThreshold: tft })) ? null : 'Couldn’t save the tax-free threshold.';
    if (!e && owner && startKey !== employee.startDate) e = (await updateEmployee(employee.id, { startDate: startKey })) ? null : 'Couldn’t save the start date.';
    if (!e && !owner && digits) {
      e = await saveMyTfn(digits);
      if (!e) {
        setTfn('');
        setShownTfn(null);
      }
    }
    setBusy(false);
    setMessage(e ? { text: e, error: true } : { text: 'Saved.' });
  }

  async function showTfn() {
    try {
      setShownTfn((await revealTfn(employee.id)) ?? 'Not given');
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : 'Couldn’t show the TFN.', error: true });
    }
  }

  return (
    <View style={s.gap}>
      {missing.length > 0 ? (
        <Note tone="warning" title="Missing STP details">{`Still needed: ${missing.join(', ').toLowerCase()}.`}</Note>
      ) : (
        <Note tone="success">These details are ready for the ATO.</Note>
      )}
      {!owner ? <Text style={s.muted}>Your employer reports your pay to the ATO each pay day (Single Touch Payroll). These details must match what the ATO has for you.</Text> : null}

      <Card title="Legal name" icon={OwnerIcons.people}>
        <FormField label="First name"><TextField value={d.firstName} onChangeText={(t) => set({ firstName: t })} accessibilityLabel="First name" /></FormField>
        <FormField label="Middle name (optional)"><TextField value={d.middleName} onChangeText={(t) => set({ middleName: t })} accessibilityLabel="Middle name" /></FormField>
        <FormField label="Family name"><TextField value={d.familyName} onChangeText={(t) => set({ familyName: t })} accessibilityLabel="Family name" /></FormField>
        <FormField label="Date of birth (DD/MM/YYYY)"><TextField value={dob} onChangeText={setDob} placeholder="DD/MM/YYYY" keyboardType="numbers-and-punctuation" accessibilityLabel="Date of birth" /></FormField>
      </Card>

      <Card title="Home address" icon={OwnerIcons.info}>
        <FormField label="Street address"><TextField value={d.addressLine1} onChangeText={(t) => set({ addressLine1: t })} accessibilityLabel="Street address" /></FormField>
        <FormField label="Address line 2 (optional)"><TextField value={d.addressLine2} onChangeText={(t) => set({ addressLine2: t })} accessibilityLabel="Address line 2" /></FormField>
        <FormField label="Suburb"><TextField value={d.suburb} onChangeText={(t) => set({ suburb: t })} accessibilityLabel="Suburb" /></FormField>
        <Text style={styles.label}>State or territory</Text>
        <View style={styles.chips}>
          {AU_STATES.map((st) => (
            <Pressable key={st} onPress={() => set({ state: st })} accessibilityRole="button" accessibilityState={{ selected: d.state === st }} style={[styles.chip, d.state === st && styles.chipOn]}>
              <Text style={[styles.chipText, d.state === st && styles.chipTextOn]}>{st}</Text>
            </Pressable>
          ))}
        </View>
        <FormField label="Postcode"><TextField value={d.postcode} onChangeText={(t) => set({ postcode: t.replace(/\D/g, '').slice(0, 4) })} keyboardType="number-pad" accessibilityLabel="Postcode" /></FormField>
      </Card>

      <Card title="Tax file number declaration" icon={OwnerIcons.receipt}>
        {employee.hasTfn ? (
          <View style={s.gap}>
            <View style={s.listRow}>
              <Text style={[s.text, s.flex]}>TFN given {shownTfn ? `(${shownTfn})` : ''}</Text>
              <Badge label="Saved securely" tone="success" />
            </View>
            {!shownTfn ? (
              owner ? (
                <MfaGate reason="Before seeing any part of a TFN, confirm it’s you.">
                  <Button label="Show last 3 digits" variant="secondary" onPress={showTfn} />
                </MfaGate>
              ) : (
                <Button label="Show last 3 digits" variant="secondary" onPress={showTfn} />
              )
            ) : null}
          </View>
        ) : (
          <Text style={s.text}>No TFN given yet.</Text>
        )}
        {!owner ? (
          <FormField label={employee.hasTfn ? 'Replace your TFN (optional)' : 'Your TFN'}>
            <TextField value={tfn} onChangeText={(t) => setTfn(t.replace(/\D/g, '').slice(0, 9))} keyboardType="number-pad" secureTextEntry placeholder="9 digits" accessibilityLabel="Tax file number" />
          </FormField>
        ) : !employee.hasTfn ? (
          <Text style={s.muted}>Only the employee can type in their TFN (in the app, under Payslips &gt; Tax details).</Text>
        ) : null}
        {!employee.hasTfn ? (
          <>
            <Text style={styles.label}>If there’s no TFN, why not?</Text>
            {(Object.keys(TFN_EXEMPTION_LABEL) as TfnExemption[]).map((k) => (
              <Choice key={k} label={TFN_EXEMPTION_LABEL[k]} selected={d.tfnExemption === k} onPress={() => set({ tfnExemption: d.tfnExemption === k ? null : k })} />
            ))}
            {d.tfnExemption === 'refused' ? <Note tone="warning">Without a TFN, tax is taken out at the highest rate (47%).</Note> : null}
          </>
        ) : null}
        <Text style={styles.label}>Residency for tax purposes</Text>
        {(Object.keys(RESIDENCY_LABEL) as Residency[]).map((k) => (
          <Choice key={k} label={RESIDENCY_LABEL[k]} selected={d.residency === k} onPress={() => set({ residency: k })} />
        ))}
        <SwitchRow label="Claim the tax-free threshold" hint="Usually yes with your main job, and no with a second job." value={tft} onChange={setTft} disabled={d.residency !== 'resident'} />
        <SwitchRow label="Study or training support loan" hint="HELP, VSL, SFSS, SSL or TSL debt." value={d.studyLoan} onChange={(v) => set({ studyLoan: v })} />
        {d.studyLoan ? <Note tone="info">NexGain doesn’t add the extra study loan withholding yet, so you may owe some at tax time.</Note> : null}
      </Card>

      {owner && (
        <Card title="Employment" icon={OwnerIcons.calendar}>
          <FormField label="Start date (DD/MM/YYYY)"><TextField value={start} onChangeText={setStart} placeholder="DD/MM/YYYY" keyboardType="numbers-and-punctuation" accessibilityLabel="Start date" /></FormField>
          <Text style={s.muted}>Worker type: {employee.employmentType || 'Full-time'} · Payroll ID: {employee.employeeId}</Text>
          {salaried ? (
            <>
              <Text style={styles.label}>Salary: full-time or part-time?</Text>
              <Choice label="Full-time" selected={d.salaryBasis === 'F'} onPress={() => set({ salaryBasis: 'F' })} />
              <Choice label="Part-time" selected={d.salaryBasis === 'P'} onPress={() => set({ salaryBasis: 'P' })} />
            </>
          ) : null}
          <FormField label="Last day (only if they’ve left, DD/MM/YYYY)"><TextField value={end} onChangeText={setEnd} placeholder="DD/MM/YYYY" keyboardType="numbers-and-punctuation" accessibilityLabel="Last day" /></FormField>
          {end.trim() ? (
            <>
              <Text style={styles.label}>Why did they leave?</Text>
              {(Object.keys(CESSATION_LABEL) as CessationReason[]).map((k) => (
                <Choice key={k} label={CESSATION_LABEL[k]} selected={d.cessationReason === k} onPress={() => set({ cessationReason: k })} />
              ))}
              <Text style={s.muted}>Their next pay run is reported as their final one. Then finalise them from Single Touch Payroll.</Text>
            </>
          ) : null}
        </Card>
      )}

      {message ? <Note tone={message.error ? 'danger' : 'success'}>{message.text}</Note> : null}
      <Button label={busy ? 'Saving…' : 'Save'} onPress={save} disabled={busy} />
    </View>
  );
}

const styles = StyleSheet.create({
  label: { color: C.text, fontSize: 14, fontWeight: '600', marginTop: Spacing.one },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { minHeight: 40, minWidth: 56, paddingHorizontal: Spacing.two + 4, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { color: C.text, fontSize: 15, fontWeight: '700' },
  chipTextOn: { color: C.onAccent },
});
