// NexGain Delivery & Logistics, owner: one driver (/delivery/driver/[id]).
//   Pay agreement editor: employees get an hourly rate (paid through payroll);
//   subcontractors get a rate per drop and a cut (the slider), plus who pays
//   fuel, tolls and fines. A live summary shows what it means in dollars.
//   "Send to driver": they read it and accept it in the driver app. Until they
//   accept, the agreement they already accepted (if any) stays in force.
//   Van: which van they drive. Driver details: licence + expiry, e-tag.
import { useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Text, View } from 'react-native';

import { FormField, OptionSheet, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { addDaysKey, todayKey } from '@/data/business-time';

import { Choice, DlIcons, dlStyles as st, ListRow, Message, OptionalDate, PercentSlider, SampleBanner, Tag } from '../components/dl-ui';
import { assignVan, makeWeeklyInvoice, saveDriverDetails, sendAgreement, useDelivery } from '../data/delivery';
import { money, numOrNull } from '../data/numbers';
import { agreementLines, currentAgreement, latestAgreement, waitingAgreement, type AgreementDraft } from '../data/pay-logic';
import { hoursText, weekStartKey, workedMinutes } from '../data/shift-logic';
import { myStops } from '../data/stats';
import type { PaidBy } from '../data/types';

const PAID_BY: { id: PaidBy; label: string }[] = [
  { id: 'business', label: 'The business' },
  { id: 'driver', label: 'The driver' },
];

export function DriverScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const d = useDelivery();
  const driver = d.drivers.find((x) => x.employeeId === id) ?? null;
  const current = driver ? currentAgreement(d.agreements, driver.employeeId) : null;
  const waiting = driver ? waitingAgreement(d.agreements, driver.employeeId) : null;
  const latest = driver ? latestAgreement(d.agreements, driver.employeeId) : null;

  const start = waiting ?? current;
  const [hourly, setHourly] = useState('');
  const [drop, setDrop] = useState('');
  const [cut, setCut] = useState(85);
  const [fuel, setFuel] = useState<PaidBy>('business');
  const [tolls, setTolls] = useState<PaidBy>('business');
  const [fines, setFines] = useState<PaidBy>('driver');
  const [notes, setNotes] = useState('');
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: 'error' | 'ok' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [vanSheet, setVanSheet] = useState(false);

  const [licence, setLicence] = useState('');
  const [licenceClass, setLicenceClass] = useState('');
  const [licenceExpiry, setLicenceExpiry] = useState<string | null>(null);
  const [etagProvider, setEtagProvider] = useState('');
  const [etag, setEtag] = useState('');

  // Their agreement, or the usual numbers from Settings.
  // Fill the editor once the data has loaded (once only).
  if (driver && !ready) {
    setHourly(String(start?.hourlyRate ?? d.settings.defaultHourlyRate));
    setDrop(String(start?.ratePerDrop ?? d.settings.defaultRatePerDrop));
    setCut(start?.cutPercent ?? d.settings.defaultSubbieCut);
    setFuel(start?.fuelPaidBy ?? (driver.kind === 'subcontractor' ? 'driver' : d.settings.defaultFuelPaidBy));
    setTolls(start?.tollsPaidBy ?? (driver.kind === 'subcontractor' ? 'driver' : 'business'));
    setFines(start?.finesPaidBy ?? 'driver');
    setNotes(start?.notes ?? '');
    setLicence(driver.licenceNumber);
    setLicenceClass(driver.licenceClass);
    setLicenceExpiry(driver.licenceExpiry);
    setEtagProvider(driver.etagProvider);
    setEtag(driver.etagNumber);
    setReady(true);
  }

  if (!driver) {
    return (
      <OwnerScreen>
        <PageHeader title="Driver" onBack={() => goBack('/delivery/drivers' as Href)} />
        <Text style={st.muted}>{d.loaded ? 'This driver isn’t part of your business any more.' : 'Loading…'}</Text>
      </OwnerScreen>
    );
  }

  const employee = driver.kind === 'employee';
  const draft: AgreementDraft = {
    kind: driver.kind,
    hourlyRate: numOrNull(hourly),
    ratePerDrop: numOrNull(drop),
    cutPercent: cut,
    fuelPaidBy: fuel,
    tollsPaidBy: tolls,
    finesPaidBy: fines,
    notes,
  };
  const problem = employee
    ? draft.hourlyRate === null || draft.hourlyRate <= 0 || draft.hourlyRate > 500
      ? 'Enter the hourly rate.'
      : null
    : draft.ratePerDrop === null || draft.ratePerDrop <= 0 || draft.ratePerDrop > 100
      ? 'Enter the rate per drop.'
      : null;

  async function send() {
    if (problem) return setMessage({ text: problem, tone: 'error' });
    setBusy(true);
    const err = await sendAgreement(driver!.employeeId, draft);
    setBusy(false);
    setMessage(err ? { text: err, tone: 'error' } : { text: `Sent. ${driver!.name} will be asked to accept it in the driver app.`, tone: 'ok' });
  }

  async function saveDetails() {
    setBusy(true);
    const err = await saveDriverDetails(driver!.employeeId, { licenceNumber: licence, licenceClass, licenceExpiry, etagProvider, etagNumber: etag });
    setBusy(false);
    setMessage(err ? { text: err, tone: 'error' } : { text: 'Driver details saved.', tone: 'ok' });
  }

  const today = todayKey();
  const stops = myStops(d, driver.employeeId, today);
  const open = d.shifts.find((s) => s.employeeId === driver.employeeId && !s.endedAt) ?? null;
  const van = d.vans.find((v) => v.id === driver.vanId) ?? null;
  const vanOptions = ['No van', ...d.vans.filter((v) => v.active).map((v) => `${v.name}${v.rego ? ` · ${v.rego}` : ''}`)];
  const vanLabel = van ? `${van.name}${van.rego ? ` · ${van.rego}` : ''}` : 'No van';

  return (
    <OwnerScreen>
      <PageHeader title={driver.name} subtitle={employee ? 'Employee driver (payroll)' : 'Subcontractor (ABN, weekly invoice)'} onBack={() => goBack('/delivery/drivers' as Href)} />
      {d.sample ? <SampleBanner /> : null}
      <Message text={message?.text ?? null} tone={message?.tone} />

      <Card title="Today" icon={DlIcons.clock}>
        <Text style={st.body}>
          {open ? `On shift since ${new Date(open.startedAt).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })} · ${hoursText(workedMinutes(open))} worked` : 'Not clocked in.'}
        </Text>
        <Text style={st.muted}>
          {stops.filter((p) => p.status === 'delivered').length} delivered · {stops.filter((p) => p.status === 'failed').length} failed · {stops.length} parcels today
        </Text>
      </Card>

      <Card title="Van" icon={DlIcons.truck}>
        <ListRow first title={vanLabel} detail="Tap to change which van they drive." onPress={() => setVanSheet(true)} />
      </Card>
      <OptionSheet
        visible={vanSheet}
        title="Which van?"
        options={vanOptions}
        value={vanLabel}
        onClose={() => setVanSheet(false)}
        onSelect={async (label) => {
          const v = d.vans.find((x) => `${x.name}${x.rego ? ` · ${x.rego}` : ''}` === label) ?? null;
          const err = await assignVan(driver.employeeId, v?.id ?? null);
          setMessage(err ? { text: err, tone: 'error' } : { text: v ? `${driver.name} now drives ${v.name}.` : 'Van removed.', tone: 'ok' });
        }}
      />

      <Card
        title="Pay agreement"
        icon={DlIcons.money}
        right={
          latest?.status === 'sent' ? <Tag text="Waiting to accept" tone="info" /> : latest?.status === 'declined' ? <Tag text="Declined" tone="danger" /> : current ? <Tag text="Accepted" tone="success" /> : <Tag text="Not sent yet" tone="warning" />
        }>
        {latest?.status === 'declined' ? <Text style={[st.body, st.danger]}>They declined: {latest.declineReason || 'no reason given'}. Change it and send again.</Text> : null}
        {current && waiting ? <Text style={st.muted}>The agreement they accepted stays in force until they accept the new one.</Text> : null}

        {employee ? (
          <FormField label="Hourly rate ($)">
            <TextField value={hourly} onChangeText={setHourly} keyboardType="decimal-pad" placeholder="e.g. 32" accessibilityLabel="Hourly rate" />
          </FormField>
        ) : (
          <>
            <FormField label="Rate per drop ($)">
              <TextField value={drop} onChangeText={setDrop} keyboardType="decimal-pad" placeholder="e.g. 2.50" accessibilityLabel="Rate per drop" />
            </FormField>
            <FormField label={`Their cut: ${cut}% (you keep ${100 - cut}%)`}>
              <PercentSlider value={cut} onChange={setCut} label="Subcontractor cut" />
            </FormField>
          </>
        )}
        <FormField label="Who pays for fuel?">
          <Choice options={PAID_BY} value={fuel} onChange={setFuel} label="Who pays for fuel" />
        </FormField>
        <FormField label="Who pays tolls?">
          <Choice options={PAID_BY} value={tolls} onChange={setTolls} label="Who pays tolls" />
        </FormField>
        <FormField label="Who pays fines?">
          <Choice options={PAID_BY} value={fines} onChange={setFines} label="Who pays fines" />
        </FormField>
        <FormField label="Anything else (optional)">
          <TextField value={notes} onChangeText={setNotes} multiline maxLength={1000} placeholder="e.g. Van supplied, Mon–Fri runs" accessibilityLabel="Agreement notes" />
        </FormField>

        <View style={[st.card, { backgroundColor: 'transparent' }]} accessibilityLabel="Summary">
          <Text style={st.title}>Summary</Text>
          {agreementLines(draft).map((l) => (
            <Text key={l} style={st.body}>
              • {l}
            </Text>
          ))}
        </View>
        <Button label={busy ? 'Sending…' : current || waiting ? 'Send updated agreement' : 'Send to driver'} icon={DlIcons.check} onPress={send} disabled={busy || d.sample} />
      </Card>

      <Card title="Driver details" icon={DlIcons.doc}>
        <FormField label="Driver's licence number">
          <TextField value={licence} onChangeText={setLicence} autoCapitalize="characters" maxLength={30} accessibilityLabel="Licence number" />
        </FormField>
        <FormField label="Licence class">
          <TextField value={licenceClass} onChangeText={setLicenceClass} autoCapitalize="characters" maxLength={10} placeholder="e.g. C, LR, MR" accessibilityLabel="Licence class" />
        </FormField>
        <FormField label="Licence expiry">
          <OptionalDate label="Licence expiry" value={licenceExpiry} onChange={setLicenceExpiry} />
        </FormField>
        <FormField label="E-tag provider">
          <TextField value={etagProvider} onChangeText={setEtagProvider} maxLength={40} placeholder="e.g. Linkt" accessibilityLabel="E-tag provider" />
        </FormField>
        <FormField label="E-tag number">
          <TextField value={etag} onChangeText={setEtag} maxLength={40} accessibilityLabel="E-tag number" />
        </FormField>
        <Button label="Save details" variant="secondary" onPress={saveDetails} disabled={busy || d.sample} />
      </Card>

      <Card>
        <ListRow first icon={DlIcons.clock} title="Timesheets" detail="Their shifts, breaks and hours." onPress={() => router.push({ pathname: '/delivery/timesheets', params: { driver: driver.employeeId } } as Href)} />
        <ListRow
          icon={DlIcons.person}
          title={employee ? 'Employee profile & payroll' : 'Subcontractor profile & invoices'}
          detail={employee ? 'Bank, tax, super and payslips.' : 'ABN, insurance and their invoices.'}
          onPress={() => router.push((employee ? `/delivery/employee/${driver.employeeId}` : `/delivery/contractors/${driver.employeeId}`) as Href)}
        />
        {current && !employee ? (
          <Text style={st.small}>
            Each week: drops × {money(current.ratePerDrop ?? 0)} × {current.cutPercent}%, minus tolls and fines they pay. Made automatically every Monday.
          </Text>
        ) : null}
        {current && !employee ? (
          <Button
            variant="secondary"
            label="Make last week’s invoice now"
            disabled={busy || d.sample}
            onPress={async () => {
              setBusy(true);
              const err = await makeWeeklyInvoice(driver.employeeId, addDaysKey(weekStartKey(todayKey()), -7));
              setBusy(false);
              setMessage(err ? { text: err, tone: 'error' } : { text: 'Made as a draft. They check it and send it to you from their Invoices tab.', tone: 'ok' });
            }}
          />
        ) : null}
      </Card>
    </OwnerScreen>
  );
}
