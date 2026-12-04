// Review and send an STP report (owner, Australia only).
//   /stp/send?kind=pay_event&payRunId=...          a pay run (on or before pay day)
//   /stp/send?kind=update&financialYear=2027        corrected year-to-date totals
//   /stp/send?kind=correction&payRunId=...          after a pay run was marked as a mistake
//   /stp/send?kind=finalisation&financialYear=2027[&employeeIds=...]
// The server builds the report from the saved payslips and checks it; this
// screen shows exactly what will be sent (TFNs are never shown), every
// problem with a Fix button, the declaration, then two-step login and Send.
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Badge, Button, Card, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { systemLink } from '@/components/leave/links';
import { router } from '@/lib/nav';

import { financialYearLabel, totalGross, type StpIssue, type StpKind, type StpReport } from '../shared';
import { isStpBusiness, KIND_LABEL, previewReport, sendReport, type ReportRequest } from '../store';
import { MfaGate } from '../components/mfa-gate';
import { PayrollSessionTimeout } from '../components/session-timeout';
import { money, Note, openStp, prettyDate, Row, stpStyles as s, Tick } from '../components/ui';

const KINDS: StpKind[] = ['pay_event', 'update', 'finalisation', 'correction'];

const KIND_INTRO: Record<StpKind, string> = {
  pay_event: 'This pay run, and each employee’s year-to-date totals.',
  update: 'Everyone’s corrected year-to-date totals. No new pay is reported.',
  correction: 'Fixes year-to-date totals after a pay run was marked as a mistake.',
  finalisation: 'Tells the ATO these employees’ pay for the year is complete. Their income statement in myGov becomes “Tax ready”.',
};

export function StpSendScreen() {
  const business = useBusiness();
  const params = useLocalSearchParams<{ kind?: string; payRunId?: string; financialYear?: string; employeeIds?: string; zeroEmployeeIds?: string }>();
  const kind = (KINDS.includes(params.kind as StpKind) ? params.kind : 'pay_event') as StpKind;
  const request: ReportRequest = {
    kind,
    payRunId: params.payRunId || undefined,
    financialYear: params.financialYear ? Number(params.financialYear) : undefined,
    employeeIds: params.employeeIds ? params.employeeIds.split(',') : undefined,
    zeroEmployeeIds: params.zeroEmployeeIds ? params.zeroEmployeeIds.split(',') : undefined,
  };
  const key = JSON.stringify(request);

  const [preview, setPreview] = useState<{ report: StpReport; issues: StpIssue[]; late: boolean; totalsOk: boolean; alreadySent: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [name, setName] = useState(business?.ownerName ?? '');
  const [sending, setSending] = useState(false);

  const fetchPreview = useCallback(
    () =>
      previewReport(JSON.parse(key)).then((r) => {
        if (r.data === null) return setError(r.error);
        setError(null);
        setPreview(r.data);
      }),
    [key],
  );
  useEffect(() => {
    fetchPreview();
  }, [fetchPreview]);
  // "Check again" / "Try again": clears the old result first.
  const load = () => {
    setError(null);
    setPreview(null);
    fetchPreview();
  };

  if (business && !isStpBusiness(business)) return <Redirect href={systemLink('/payroll') as never} />;

  async function send() {
    setSending(true);
    setError(null);
    const r = await sendReport(request, name);
    setSending(false);
    if (r.data === null) {
      setError(r.error);
      if (r.issues && preview) setPreview({ ...preview, issues: r.issues });
      return;
    }
    router.replace(systemLink(`/stp/submission/${r.data.submissionId}`) as never);
  }

  function fix(issue: StpIssue) {
    if (issue.fix === 'employee' && issue.employeeId) openStp(`/stp/employee/${issue.employeeId}`);
    else if (issue.fix === 'setup') openStp('/stp/setup');
    else if (issue.fix === 'business') openStp('/stp');
    else goBack(systemLink('/payroll') as never);
  }

  const report = preview?.report;
  const canSend = !!report && preview.issues.length === 0 && preview.totalsOk && !preview.alreadySent && agreed && name.trim().length >= 2;

  return (
    <PayrollSessionTimeout>
      <OwnerScreen>
        <PageHeader title={`Send ${KIND_LABEL[kind].toLowerCase()} to ATO`} subtitle={KIND_INTRO[kind]} onBack={() => goBack(systemLink('/stp') as never)} />
        {!preview && !error ? <ActivityIndicator color={C.accent} /> : null}
        {error ? <Note tone="danger" title="Couldn’t continue" action={!preview ? <Button label="Try again" variant="secondary" onPress={load} /> : undefined}>{error}</Note> : null}

        {report && (
          <>
            {preview.alreadySent ? <Note tone="info" title="Already reported">This pay run has already been sent to the ATO. To fix amounts, send an update event from Single Touch Payroll.</Note> : null}
            {preview.late ? <Note tone="warning" title="This pay run is late">Pay day was {prettyDate(report.payDate)}. STP reports are due on or before pay day: send it now.</Note> : null}
            {!preview.totalsOk ? <Note tone="danger" title="Totals don’t match">The report doesn’t add up to the payslips, so it can’t be sent. Please contact NexGain support.</Note> : null}

            {preview.issues.length > 0 && (
              <Card title={`Fix ${preview.issues.length} ${preview.issues.length === 1 ? 'problem' : 'problems'} first`} icon={OwnerIcons.info}>
                {preview.issues.map((issue, i) => (
                  <View key={i} style={[s.listRow, i > 0 && s.divider]}>
                    <Text style={[s.text, s.flex]}>{issue.message}</Text>
                    <Button label="Fix" variant="secondary" onPress={() => fix(issue)} />
                  </View>
                ))}
                <Button label="Check again" variant="secondary" onPress={load} />
              </Card>
            )}

            <Card title="Summary" icon={OwnerIcons.receipt}>
              <Row label="Report" value={KIND_LABEL[report.kind]} />
              <Row label={report.kind === 'pay_event' ? 'Pay date' : 'Date'} value={prettyDate(report.payDate)} />
              <Row label="Financial year" value={financialYearLabel(report.financialYear)} />
              <Row label="Employees" value={String(report.payees.length)} />
              {report.kind === 'pay_event' ? (
                <>
                  <Row label="Gross pay (this pay run)" value={money(report.totals.gross)} strong />
                  <Row label="PAYG withheld (this pay run)" value={money(report.totals.paygWithheld)} strong />
                </>
              ) : null}
              <Row label="ABN · branch" value={`${report.payer.abn} · ${report.payer.branch}`} last />
            </Card>

            <Card title="Each employee (year to date)" icon={OwnerIcons.people}>
              {report.payees.map((p, i) => (
                <View key={p.employeeId} style={[s.gap, i > 0 && s.divider, { paddingTop: i > 0 ? 12 : 0 }]}>
                  <View style={s.listRow}>
                    <Text style={[s.title, s.flex]}>{[p.name.first, p.name.middle, p.name.family].filter(Boolean).join(' ')}</Text>
                    {p.final ? <Badge label="Final" tone="info" /> : null}
                  </View>
                  <Row label="Payroll ID" value={p.payrollId} />
                  <Row label="Tax treatment" value={p.taxTreatment} />
                  <Row label="Gross (salary and wages)" value={money(p.ytd.gross)} />
                  {p.ytd.overtime ? <Row label="Overtime" value={money(p.ytd.overtime)} /> : null}
                  {Object.entries(p.ytd.paidLeave).map(([k, v]) => (
                    <Row key={k} label="Paid leave" value={money(v ?? 0)} />
                  ))}
                  <Row label="Total gross" value={money(totalGross(p.ytd))} strong />
                  <Row label="PAYG withheld" value={money(p.ytd.paygWithheld)} />
                  <Row label="Super (qualifying earnings)" value={money(p.ytd.qualifyingEarnings)} />
                  <Row label="Super liability" value={money(p.ytd.superLiability)} last />
                </View>
              ))}
              {report.payees.length === 0 ? <Text style={s.muted}>No employees to report.</Text> : null}
              <Text style={s.muted}>TFNs are added securely when the report is sent. They’re never shown here.</Text>
            </Card>

            {!preview.alreadySent && (
              <Card title="Declaration" icon={OwnerIcons.check}>
                <Tick
                  label="I declare that the information in this report is true and correct, and that I’m authorised to make this declaration."
                  checked={agreed}
                  onPress={() => setAgreed(!agreed)}
                />
                <FormField label="Your full name">
                  <TextField value={name} onChangeText={setName} accessibilityLabel="Your full name" />
                </FormField>
                <MfaGate reason="Before sending payroll to the ATO, confirm it’s you.">
                  <Button label={sending ? 'Sending…' : 'Send to ATO'} icon={OwnerIcons.check} onPress={send} disabled={!canSend || sending} />
                </MfaGate>
              </Card>
            )}
          </>
        )}
      </OwnerScreen>
    </PayrollSessionTimeout>
  );
}
