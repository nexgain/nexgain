// The STP pieces that plug into existing pages in all five systems. Each one
// shows nothing unless the business is in Australia.
//   StpBanner            dashboards and Payroll: set up / overdue / finalise reminders
//   StpPayRunsCard       Payroll: each pay run's STP status and "Send to ATO"
//   StpSettingsRow       Payroll > Payroll Settings: opens Single Touch Payroll
//   EmployeeStpCard      owner's employee profile: "Missing STP details" badge
//   IncomeStatementNote  employee Payslips: myGov income statement + tax details
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ActionRow, Badge, Button, Card, Icon, OwnerIcons } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { useCurrentEmployee } from '@/data/current-employee';
import { useEmployees, type Employee } from '@/data/employees';
import { loadPayRuns, usePayRuns } from '@/data/pay-runs';
import { systemLink } from '@/components/leave/links';
import { router } from '@/lib/nav';

import { financialYearLabel } from '../shared';
import {
  finalisationDue,
  isOverdue,
  isStpBusiness,
  isStpEmployee,
  loadMyStp,
  loadStp,
  missingStpDetails,
  payEventFor,
  STATUS_LABEL,
  STATUS_TONE,
  useStp,
  voidPayRun,
} from '../store';
import { Note, openStp, prettyDate, stpStyles as s, todayKey } from './ui';

let loadedOnce = false;
/** Loads STP once per app session for owners (then each screen refreshes as needed). */
function useStpLoaded() {
  const business = useBusiness();
  const au = isStpBusiness(business);
  useEffect(() => {
    if (!au || !business?.id) return;
    if (!loadedOnce) {
      loadedOnce = true;
      loadStp();
      loadPayRuns().catch(() => {});
    }
  }, [au, business?.id]);
  return au;
}

export function StpBanner() {
  const au = useStpLoaded();
  const stp = useStp();
  const runs = usePayRuns();
  const employees = useEmployees();
  if (!au || !stp.loaded || stp.notReady) return null;
  const today = todayKey();
  if (!stp.settings?.setupCompletedAt) {
    // Only once they have employees to pay.
    if (!employees.some((e) => isStpEmployee(e) && !e.deletedAt)) return null;
    return (
      <Note tone="info" title="Set up Single Touch Payroll" action={<Button label="Set up STP" onPress={() => openStp('/stp/setup')} />}>
        Australian businesses must report each pay run to the ATO. It takes about 5 minutes.
      </Note>
    );
  }
  const overdue = runs.filter((r) => isOverdue(r, stp, today) && r.payDate < today);
  const dueToday = runs.filter((r) => isOverdue(r, stp, today) && r.payDate === today);
  const due = finalisationDue(today, stp.submissions);
  const rejected = stp.submissions.filter((x) => x.status === 'rejected' && !stp.submissions.some((y) => y.createdAt > x.createdAt && y.kind === x.kind && y.payRunId === x.payRunId && y.status === 'accepted'));
  return (
    <>
      {overdue.length > 0 ? (
        <Note tone="danger" title={`STP overdue: ${overdue.length} pay run${overdue.length === 1 ? '' : 's'} not reported`} action={<Button label="Send now" onPress={() => router.push(systemLink('/payroll') as never)} />}>
          Reports must reach the ATO on or before pay day.
        </Note>
      ) : dueToday.length > 0 ? (
        <Note tone="warning" title="Send today’s pay run to the ATO" action={<Button label="Send to ATO" onPress={() => openStp(`/stp/send?kind=pay_event&payRunId=${dueToday[0].id}`)} />}>
          It’s pay day: report it through Single Touch Payroll today.
        </Note>
      ) : null}
      {rejected.length > 0 ? (
        <Note tone="danger" title="The ATO rejected an STP report" action={<Button label="See why" variant="secondary" onPress={() => openStp(`/stp/submission/${rejected[0].id}`)} />}>
          Fix it and send it again.
        </Note>
      ) : null}
      {due ? (
        <Note tone="warning" title={`Finalise STP for ${financialYearLabel(due.financialYear)}`} action={<Button label="Finalise" variant="secondary" onPress={() => openStp(`/stp/send?kind=finalisation&financialYear=${due.financialYear}`)} />}>
          {`Due ${prettyDate(due.dueDate)}, after your last pay run for June.`}
        </Note>
      ) : null}
    </>
  );
}

export function StpPayRunsCard() {
  const au = useStpLoaded();
  const stp = useStp();
  const runs = usePayRuns();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pastOpen, setPastOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  if (!au || !stp.loaded || stp.notReady || !stp.settings?.setupCompletedAt) return null;
  const today = todayKey();
  const setupDay = stp.settings.setupCompletedAt.slice(0, 10);

  async function markMistake(id: string) {
    setBusy(id);
    setError(null);
    const r = await voidPayRun(id, 'Marked as a mistake by the owner');
    setBusy(null);
    if (r.error) setError(r.error);
  }

  const info = (run: (typeof runs)[number]) => {
    const sent = payEventFor(run.id, stp.submissions);
    const voided = stp.voidedPayRuns.includes(run.id);
    const corrected = stp.submissions.some((x) => x.kind === 'correction' && x.payRunId === run.id && x.status === 'accepted');
    const overdue = isOverdue(run, stp, today) && run.payDate < today;
    const beforeStp = run.payDate < setupDay;
    const canSend = !voided && !beforeStp && (!sent || sent.status === 'rejected');
    return { sent, voided, corrected, overdue, beforeStp, canSend };
  };
  // Up front: just ONE pay run, the newest one not sent to the ATO yet (or rejected).
  // Once it's sent it moves into "Previous STP reports" with all the others. Older
  // ones still to send are in there too, and the red banner above warns about them.
  const next = runs.find((r) => info(r).canSend);
  const current = next ? [next] : [];
  const olderToSend = runs.filter((r) => r !== next && (info(r).canSend || (info(r).voided && !info(r).corrected))).length;
  const past = runs.filter((r) => !current.includes(r));
  const shownPast = showAll ? past : past.slice(0, 5);

  const renderRun = (run: (typeof runs)[number], i: number) => {
    const { sent, voided, corrected, overdue, beforeStp, canSend } = info(run);
    const label = voided ? (corrected ? 'Corrected' : 'Marked as a mistake') : sent ? STATUS_LABEL[sent.status] : overdue ? 'Overdue' : beforeStp ? 'Before STP' : 'Not sent';
    const tone = voided ? 'neutral' : sent ? STATUS_TONE[sent.status] : overdue ? 'danger' : beforeStp ? 'neutral' : 'warning';
    return (
          <View key={run.id} style={[s.gap, i > 0 && s.divider, { paddingTop: i > 0 ? 8 : 0 }]}>
            <View style={s.listRow}>
              <View style={s.flex}>
                <Text style={s.title}>Payroll {String(run.payrollNumber).padStart(3, '0')}</Text>
                <Text style={s.muted}>Pay day {prettyDate(run.payDate)}</Text>
              </View>
              <Badge label={label} tone={tone} />
              {sent ? (
                <Pressable onPress={() => openStp(`/stp/submission/${sent.id}`)} accessibilityRole="button" accessibilityLabel="Open report">
                  <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={14} />
                </Pressable>
              ) : null}
            </View>
            <View style={s.buttons}>
              {canSend ? <Button label="Send to ATO" onPress={() => openStp(`/stp/send?kind=pay_event&payRunId=${run.id}`)} /> : null}
              {voided && !corrected ? <Button label="Send correction" onPress={() => openStp(`/stp/send?kind=correction&payRunId=${run.id}`)} /> : null}
              {sent?.status === 'accepted' && !voided ? (
                <Button label={busy === run.id ? 'Saving…' : 'Mark as a mistake'} variant="secondary" disabled={busy === run.id} onPress={() => markMistake(run.id)} />
              ) : null}
            </View>
          </View>
    );
  };

  return (
    <Card title="Single Touch Payroll" icon={OwnerIcons.receipt} right={<Pressable onPress={() => openStp('/stp')} accessibilityRole="button"><Text style={s.link}>History</Text></Pressable>}>
      <Text style={s.muted}>After you’ve paid a pay run, send it to the ATO (on or before pay day).</Text>
      {error ? <Note tone="danger">{error}</Note> : null}
      {runs.length === 0 ? (
        <Text style={s.muted}>No pay runs yet.</Text>
      ) : current.length === 0 ? (
        <Text style={s.muted}>Nothing to send right now. Previous STP reports are below.</Text>
      ) : (
        current.map((run, i) => renderRun(run, i))
      )}
      {olderToSend > 0 ? (
        <Text style={[s.muted, { color: C.danger }]}>
          {olderToSend} older pay run{olderToSend === 1 ? '' : 's'} still {olderToSend === 1 ? 'needs' : 'need'} sending: open Previous STP reports.
        </Text>
      ) : null}
      {past.length > 0 && (
        <Pressable
          onPress={() => setPastOpen((o) => !o)}
          accessibilityRole="button"
          accessibilityState={{ expanded: pastOpen }}
          style={({ pressed }) => [styles.pastToggle, pressed && s.pressed]}>
          <Text style={styles.pastToggleText}>{pastOpen ? 'Hide previous STP reports' : `Previous STP reports (${past.length})`}</Text>
          <View style={pastOpen && styles.chevronOpen}>
            <Icon name={OwnerIcons.chevronDown} color={C.accent} size={12} />
          </View>
        </Pressable>
      )}
      {pastOpen && shownPast.map((run, i) => renderRun(run, i + 1))}
      {pastOpen && past.length > 5 && (
        <Button label={showAll ? 'Show fewer' : `See all ${past.length} previous STP reports`} variant="secondary" onPress={() => setShowAll(!showAll)} />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  pastToggle: { flexDirection: 'row', alignItems: 'center', gap: Spacing.one, minHeight: 44, paddingTop: Spacing.two, borderTopWidth: 1, borderTopColor: C.border },
  pastToggleText: { color: C.accent, fontSize: 14, fontWeight: '600' },
  chevronOpen: { transform: [{ rotate: '180deg' }] },
});

export function StpSettingsRow({ showDivider = true }: { showDivider?: boolean }) {
  const business = useBusiness();
  if (!isStpBusiness(business)) return null;
  return <ActionRow icon={OwnerIcons.receipt} label="Single Touch Payroll (STP)" onPress={() => openStp('/stp')} showDivider={showDivider} />;
}

export function EmployeeStpCard({ employee }: { employee: Employee }) {
  const au = useStpLoaded();
  const stp = useStp();
  if (!au || !isStpEmployee(employee) || !stp.loaded || stp.notReady) return null;
  const missing = missingStpDetails(employee, stp.employees.find((r) => r.employeeId === employee.id));
  return (
    <Card title="STP details" icon={OwnerIcons.receipt} right={missing.length ? <Badge label="Missing STP details" tone="warning" /> : <Badge label="Ready" tone="success" />}>
      <Text style={s.muted}>{missing.length ? `Needed for the ATO: ${missing.join(', ').toLowerCase()}.` : 'Legal name, address, TFN declaration and employment details for Single Touch Payroll.'}</Text>
      <Button label={missing.length ? 'Fix STP details' : 'View STP details'} variant="secondary" onPress={() => openStp(`/stp/employee/${employee.id}`)} />
    </Card>
  );
}

export function IncomeStatementNote() {
  const business = useBusiness();
  const me = useCurrentEmployee();
  const stp = useStp();
  const au = isStpBusiness(business);
  useEffect(() => {
    if (au && me?.id) loadMyStp(me.id);
  }, [au, me?.id]);
  if (!au || !me || !isStpEmployee(me)) return null;
  const missing = stp.loaded && !stp.notReady ? missingStpDetails(me, stp.employees.find((r) => r.employeeId === me.id)) : [];
  return (
    <View style={s.gap}>
      {missing.length > 0 ? (
        <Note tone="warning" title="Add your tax details" action={<Button label="Add tax details" onPress={() => router.push(systemLink('/tax-details') as never)} />}>
          {`Your employer needs these for the ATO: ${missing.join(', ').toLowerCase()}.`}
        </Note>
      ) : (
        <Pressable onPress={() => router.push(systemLink('/tax-details') as never)} accessibilityRole="button">
          <Text style={s.link}>Your tax details</Text>
        </Pressable>
      )}
      <Text style={s.muted}>
        Your pay is reported to the ATO each pay day. At the end of the financial year your income statement will be in myGov (ATO online services). When it says “Tax ready”, you can do your tax return.
      </Text>
    </View>
  );
}
