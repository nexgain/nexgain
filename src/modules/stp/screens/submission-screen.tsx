// One STP report: its status (Sending -> Waiting for the ATO -> Accepted or
// Rejected), the ATO's messages in plain English, and exactly what was sent
// (TFNs masked). Reports can't be changed or deleted: a rejected one is fixed
// by correcting the details and sending again.
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { Badge, Button, Card, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { systemLink } from '@/components/leave/links';

import { financialYearLabel, totalGross } from '../shared';
import { KIND_LABEL, loadStp, refreshStpStatuses, STATUS_LABEL, STATUS_TONE, useStp } from '../store';
import { PayrollSessionTimeout } from '../components/session-timeout';
import { money, Note, openStp, prettyDate, Row, stpStyles as s } from '../components/ui';

export function StpSubmissionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const stp = useStp();
  const x = stp.submissions.find((r) => r.id === id);
  const polls = useRef(0);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!stp.loaded) loadStp();
  }, [stp.loaded]);

  // Waiting for the ATO: check every 15 seconds for up to 2 minutes (later: "Check for updates").
  useEffect(() => {
    if (x?.status !== 'pending' && x?.status !== 'sending') return;
    const t = setInterval(() => {
      polls.current += 1;
      if (polls.current > 8) return clearInterval(t);
      refreshStpStatuses();
    }, 15_000);
    return () => clearInterval(t);
  }, [x?.status]);

  if (!x) {
    return (
      <OwnerScreen>
        <PageHeader title="STP report" onBack={() => goBack(systemLink('/stp') as never)} />
        <Text style={s.muted}>{stp.loaded ? 'This report wasn’t found.' : 'Loading…'}</Text>
      </OwnerScreen>
    );
  }

  const report = x.payload;
  async function check() {
    setChecking(true);
    await refreshStpStatuses();
    setChecking(false);
  }

  return (
    <PayrollSessionTimeout>
      <OwnerScreen>
        <PageHeader title={KIND_LABEL[x.kind]} subtitle={`${prettyDate(x.payDate)} · ${financialYearLabel(x.financialYear)}`} onBack={() => goBack(systemLink('/stp') as never)} right={<Badge label={STATUS_LABEL[x.status]} tone={STATUS_TONE[x.status]} />} />
        {x.mode === 'mock' ? <Note tone="info">Test mode: this report went to a practice service, not the ATO.</Note> : null}
        {x.status === 'accepted' ? <Note tone="success" title="Accepted by the ATO">Nothing more to do for this report.</Note> : null}
        {(x.status === 'pending' || x.status === 'sending') && (
          <Note tone="info" title="Waiting for the ATO" action={<Button label={checking ? 'Checking…' : 'Check now'} variant="secondary" onPress={check} disabled={checking} />}>
            The ATO usually answers within a few minutes (sometimes up to a day). You can leave this page.
          </Note>
        )}
        {x.status === 'rejected' && (
          <Note tone="danger" title="Rejected by the ATO" action={<Button label="Fix and send again" onPress={() => openStp(x.payRunId && x.kind === 'pay_event' ? `/stp/send?kind=pay_event&payRunId=${x.payRunId}` : `/stp/send?kind=${x.kind}&financialYear=${x.financialYear}`)} />}>
            Nothing from this report was recorded. Fix what the ATO says below, then send it again.
          </Note>
        )}
        {x.status === 'failed' && (
          <Note tone="danger" title="Not sent" action={<Button label="Try again" onPress={() => openStp(x.payRunId && x.kind === 'pay_event' ? `/stp/send?kind=pay_event&payRunId=${x.payRunId}` : `/stp/send?kind=${x.kind}&financialYear=${x.financialYear}`)} />}>
            NexGain couldn’t reach the sending service, so nothing reached the ATO.
          </Note>
        )}

        {x.messages.length > 0 && (
          <Card title="Messages" icon={OwnerIcons.info}>
            {x.messages.map((m, i) => (
              <View key={i} style={[s.gap, i > 0 && s.divider, { paddingTop: i > 0 ? 8 : 0 }]}>
                <Text style={s.text}>{m.text}</Text>
                {m.code ? <Text style={s.muted} selectable>{m.code}</Text> : null}
              </View>
            ))}
          </Card>
        )}

        <Card title="What was sent" icon={OwnerIcons.receipt}>
          <Row label="Sent" value={new Date(x.createdAt).toLocaleString('en-AU')} />
          <Row label="Declared by" value={x.declaredName || '—'} />
          <Row label="Employees" value={String(x.employeeCount)} />
          {x.kind === 'pay_event' ? <Row label="Gross pay" value={money(x.totalGross)} /> : null}
          {x.kind === 'pay_event' ? <Row label="PAYG withheld" value={money(x.totalPayg)} /> : null}
          <Row label="Software" value={`${report.software?.name ?? ''} ${report.software?.version ?? ''}`.trim()} last />
          {report.payees?.map((p) => (
            <View key={p.employeeId} style={[s.gap, s.divider, { paddingTop: 8 }]}>
              <Text style={s.title}>{[p.name.first, p.name.middle, p.name.family].filter(Boolean).join(' ')}{p.final ? ' · final' : ''}</Text>
              <Row label="TFN" value={p.tfnOrExemption ?? '—'} />
              <Row label="Total gross (year to date)" value={money(totalGross(p.ytd))} />
              <Row label="PAYG withheld (year to date)" value={money(p.ytd.paygWithheld)} />
              <Row label="Super liability (year to date)" value={money(p.ytd.superLiability)} last />
            </View>
          ))}
          <Text style={s.muted}>This record can’t be changed or deleted. It’s kept for at least 5 years.</Text>
        </Card>
      </OwnerScreen>
    </PayrollSessionTimeout>
  );
}
