// Single Touch Payroll (owner, Australia only): Payroll > Payroll Settings >
// Single Touch Payroll. Shows:
//   - setup status (or "Finish setting up")
//   - business details sent with each report (editable)
//   - employees missing details
//   - send an update event / finalise the year (and for one person who left)
//   - history of every report sent, filtered by financial year
import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Badge, Button, Card, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { useEmployees } from '@/data/employees';
import { loadPayRuns, usePayRuns } from '@/data/pay-runs';
import { systemLink } from '@/components/leave/links';

import { financialYearLabel, financialYearOf, isValidAbn } from '../shared';
import {
  finalisationDue,
  isOverdue,
  isStpBusiness,
  isStpEmployee,
  KIND_LABEL,
  loadStp,
  missingStpDetails,
  refreshStpStatuses,
  saveStpSettings,
  STATUS_LABEL,
  STATUS_TONE,
  useStp,
} from '../store';
import { PayrollSessionTimeout } from '../components/session-timeout';
import { money, Note, openStp, prettyDate, Row, stpStyles as s, todayKey } from '../components/ui';

export function StpHomeScreen() {
  const business = useBusiness();
  const stp = useStp();
  const employees = useEmployees();
  const runs = usePayRuns();
  const today = todayKey();
  const [fy, setFy] = useState(financialYearOf(today));
  const [editing, setEditing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    loadStp();
    loadPayRuns().catch(() => {});
  }, []);

  if (business && !isStpBusiness(business)) return <Redirect href={systemLink('/payroll') as never} />;
  if (!stp.loaded) {
    return (
      <OwnerScreen>
        <ActivityIndicator color={C.accent} />
      </OwnerScreen>
    );
  }

  const settings = stp.settings;
  const staff = employees.filter((e) => isStpEmployee(e) && !e.deletedAt);
  const missing = staff.filter((e) => e.status !== 'inactive' && missingStpDetails(e, stp.employees.find((r) => r.employeeId === e.id)).length > 0);
  const overdue = runs.filter((r) => isOverdue(r, stp, today));
  const due = finalisationDue(today, stp.submissions);
  const years = [...new Set([financialYearOf(today), ...stp.submissions.map((x) => x.financialYear)])].sort((a, b) => b - a);
  const history = stp.submissions.filter((x) => x.financialYear === fy);
  const leavers = staff.filter((e) => {
    const r = stp.employees.find((x) => x.employeeId === e.id);
    return r?.endDate && !stp.submissions.some((x) => x.kind === 'finalisation' && x.status === 'accepted' && x.payload?.payees?.some((p) => p.employeeId === e.id));
  });
  const mock = stp.submissions.length === 0 || stp.submissions[0].mode === 'mock';

  async function check() {
    setChecking(true);
    const r = await refreshStpStatuses();
    setChecking(false);
    setMessage(r.error ?? (r.data.updated ? `${r.data.updated} report${r.data.updated === 1 ? '' : 's'} updated.` : 'No changes from the ATO yet.'));
  }

  return (
    <PayrollSessionTimeout>
      <OwnerScreen>
        <PageHeader title="Single Touch Payroll" subtitle="Your payroll reports to the ATO." onBack={() => goBack(systemLink('/payroll') as never)} />
        {stp.notReady ? <Note tone="warning" title="Not switched on yet">The STP database update hasn’t been run yet.</Note> : null}
        {!settings?.setupCompletedAt ? (
          <Note tone="warning" title="Finish setting up STP" action={<Button label="Continue setup" onPress={() => openStp('/stp/setup')} />}>
            You need to set up STP before you can report pay runs to the ATO.
          </Note>
        ) : mock ? (
          <Note tone="info" title="Test mode">Reports go to a practice service, not the ATO, until NexGain’s sending service is connected.</Note>
        ) : null}

        {overdue.length > 0 && (
          <Note tone="danger" title={`${overdue.length} pay run${overdue.length === 1 ? '' : 's'} not reported`} action={<Button label="Go to Payroll" onPress={() => goBack(systemLink('/payroll') as never)} />}>
            STP reports must be sent on or before each pay day. Send them from the pay runs on the Payroll page.
          </Note>
        )}
        {due && (
          <Note tone={due.overdueSoon ? 'danger' : 'warning'} title={`Finalise ${financialYearLabel(due.financialYear)}`} action={<Button label="Finalise the year" onPress={() => openStp(`/stp/send?kind=finalisation&financialYear=${due.financialYear}`)} />}>
            {`After your last pay run for June, finalise everyone for the year. Due ${prettyDate(due.dueDate)}.`}
          </Note>
        )}

        {settings?.setupCompletedAt && (
          <Card title="Your STP details" icon={OwnerIcons.bank} right={!editing ? <Pressable onPress={() => setEditing(true)} accessibilityRole="button"><Text style={s.link}>Edit</Text></Pressable> : undefined}>
            {editing ? (
              <EditSettings onDone={() => setEditing(false)} />
            ) : (
              <>
                <Row label="ABN" value={settings.abn.replace(/(\d{2})(\d{3})(\d{3})(\d{3})/, '$1 $2 $3 $4')} />
                <Row label="Legal name" value={settings.legalName} />
                <Row label="Branch" value={settings.branch} />
                <Row label="Contact" value={`${settings.contactName} · ${settings.contactPhone}`} />
                <Row label="Contact email" value={settings.contactEmail} />
                <Row label="Software ID (SSID)" value={settings.ssid ?? 'Not set up'} />
                <Row label="BMS ID" value={settings.bmsId} last />
              </>
            )}
          </Card>
        )}

        <Card title="Employees’ STP details" icon={OwnerIcons.people}>
          {missing.length === 0 ? (
            <Text style={s.muted}>Everyone has the details STP needs.</Text>
          ) : (
            missing.map((e, i) => (
              <View key={e.id} style={[s.listRow, i > 0 && s.divider]}>
                <View style={s.flex}>
                  <Text style={s.title}>{`${e.firstName} ${e.lastName}`.trim()}</Text>
                  <Text style={s.muted}>Missing: {missingStpDetails(e, stp.employees.find((r) => r.employeeId === e.id)).join(', ').toLowerCase()}</Text>
                </View>
                <Badge label="Missing STP details" tone="warning" />
                <Button label="Fix" variant="secondary" onPress={() => openStp(`/stp/employee/${e.id}`)} />
              </View>
            ))
          )}
        </Card>

        {settings?.setupCompletedAt && (
          <Card title="Other reports" icon={OwnerIcons.receipt}>
            <Text style={s.muted}>Pay runs are sent from the Payroll page. Use these to fix year-to-date totals, finalise the year, or finalise someone who left.</Text>
            <ActionLine title="Send an update event" detail="Sends everyone’s corrected year-to-date totals (no new pay)." onPress={() => openStp(`/stp/send?kind=update&financialYear=${financialYearOf(today)}`)} />
            <ActionLine title="Finalise the year" detail="Tells the ATO the year is complete, so income statements show as “Tax ready” in myGov. Due 14 July." onPress={() => openStp(`/stp/send?kind=finalisation&financialYear=${financialYearOf(today)}`)} divider />
            {leavers.map((e) => (
              <ActionLine
                key={e.id}
                title={`Finalise ${`${e.firstName} ${e.lastName}`.trim()} (left)`}
                detail="Do this with their final pay, or as soon as possible after."
                onPress={() => openStp(`/stp/send?kind=finalisation&financialYear=${financialYearOf(today)}&employeeIds=${e.id}`)}
                divider
              />
            ))}
          </Card>
        )}

        <Card title="History" icon={OwnerIcons.calendar} right={<Pressable onPress={check} accessibilityRole="button" disabled={checking}><Text style={s.link}>{checking ? 'Checking…' : 'Check for updates'}</Text></Pressable>}>
          {message ? <Text style={s.muted}>{message}</Text> : null}
          <View style={styles.chips}>
            {years.map((y) => (
              <Pressable key={y} onPress={() => setFy(y)} accessibilityRole="button" accessibilityState={{ selected: y === fy }} style={[styles.chip, y === fy && styles.chipOn]}>
                <Text style={[styles.chipText, y === fy && styles.chipTextOn]}>{`${y - 1}–${String(y).slice(2)}`}</Text>
              </Pressable>
            ))}
          </View>
          {history.length === 0 ? (
            <Text style={s.muted}>No reports sent in {financialYearLabel(fy)}.</Text>
          ) : (
            history.map((x, i) => {
              const run = runs.find((r) => r.id === x.payRunId);
              return (
                <Pressable key={x.id} onPress={() => openStp(`/stp/submission/${x.id}`)} accessibilityRole="button" style={({ pressed }) => [s.listRow, i > 0 && s.divider, pressed && s.pressed]}>
                  <View style={s.flex}>
                    <Text style={s.title}>
                      {KIND_LABEL[x.kind]}
                      {run ? ` · Payroll ${String(run.payrollNumber).padStart(3, '0')}` : ''}
                    </Text>
                    <Text style={s.muted}>
                      {prettyDate(x.payDate)} · {x.employeeCount} {x.employeeCount === 1 ? 'employee' : 'employees'}
                      {x.kind === 'pay_event' ? ` · ${money(x.totalGross)} gross` : ''}
                      {x.mode === 'mock' ? ' · test' : ''}
                    </Text>
                  </View>
                  <Badge label={STATUS_LABEL[x.status]} tone={STATUS_TONE[x.status]} />
                  <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={14} />
                </Pressable>
              );
            })
          )}
          <Text style={s.muted}>Reports are kept for at least 5 years and can’t be deleted.</Text>
        </Card>
      </OwnerScreen>
    </PayrollSessionTimeout>
  );
}

function ActionLine({ title, detail, onPress, divider }: { title: string; detail: string; onPress: () => void; divider?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [s.listRow, divider && s.divider, pressed && s.pressed]}>
      <View style={s.flex}>
        <Text style={s.title}>{title}</Text>
        <Text style={s.muted}>{detail}</Text>
      </View>
      <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={14} />
    </Pressable>
  );
}

function EditSettings({ onDone }: { onDone: () => void }) {
  const settings = useStp().settings!;
  const [abn, setAbn] = useState(settings.abn);
  const [legalName, setLegalName] = useState(settings.legalName);
  const [branch, setBranch] = useState(settings.branch);
  const [contactName, setContactName] = useState(settings.contactName);
  const [contactPhone, setContactPhone] = useState(settings.contactPhone);
  const [contactEmail, setContactEmail] = useState(settings.contactEmail);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!isValidAbn(abn)) return setError('That ABN isn’t valid. Check the 11 digits.');
    if (!legalName.trim()) return setError('Add your legal business name.');
    if (!/^\d{1,3}$/.test(branch.trim())) return setError('The branch number is 1 to 3 digits (usually 001).');
    if (!contactName.trim() || !contactPhone.trim() || !/@/.test(contactEmail)) return setError('Add the contact person’s name, phone and email.');
    setBusy(true);
    const e = await saveStpSettings({ abn, legalName, branch, contactName, contactPhone, contactEmail });
    setBusy(false);
    if (e) setError(e);
    else onDone();
  }

  return (
    <View style={s.gap}>
      <FormField label="ABN"><TextField value={abn} onChangeText={setAbn} keyboardType="number-pad" accessibilityLabel="ABN" /></FormField>
      <FormField label="Legal business name"><TextField value={legalName} onChangeText={setLegalName} accessibilityLabel="Legal business name" /></FormField>
      <FormField label="Branch number"><TextField value={branch} onChangeText={setBranch} keyboardType="number-pad" accessibilityLabel="Branch number" /></FormField>
      <FormField label="Contact person"><TextField value={contactName} onChangeText={setContactName} accessibilityLabel="Contact name" /></FormField>
      <FormField label="Contact phone"><TextField value={contactPhone} onChangeText={setContactPhone} keyboardType="phone-pad" accessibilityLabel="Contact phone" /></FormField>
      <FormField label="Contact email"><TextField value={contactEmail} onChangeText={setContactEmail} keyboardType="email-address" autoCapitalize="none" accessibilityLabel="Contact email" /></FormField>
      {error ? <Note tone="danger">{error}</Note> : null}
      <View style={s.buttons}>
        <Button label={busy ? 'Saving…' : 'Save'} onPress={save} disabled={busy} fill />
        <Button label="Cancel" variant="secondary" onPress={onDone} fill />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { minHeight: 36, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.pill, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { color: C.text, fontSize: 14, fontWeight: '600' },
  chipTextOn: { color: C.onAccent },
});
