// NexGain Delivery & Logistics, driver: Profile (a tab).
//   Their pay agreement (read only; the owner changes it and they accept it).
//   Driver details: licence + expiry, e-tag (they can update these).
//   Van, fuel cards (last 4 only), report an incident, the usual account pages
//   (bank, tax, super, qualifications...), log out and Delete Account.
import { useState } from 'react';
import { router as expoRouter, type Href } from 'expo-router';
import { Text } from 'react-native';

import { DeleteAccountButton } from '@/components/account/delete-account';
import { EmployeeLegalCard } from '@/components/legal/legal-link';
import { FormField, TextField } from '@/components/owner/form';
import { ActionRow, Button, Card, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { useCurrentEmployee } from '@/data/current-employee';
import { ACCOUNT_SECTIONS } from '@/data/employee-account';
import { isContractor } from '@/data/employees';
import { logOut } from '@/lib/auth';
import { myMessagesHref } from '@/lib/messages-nav';
import { router } from '@/lib/nav';

import { DlIcons, dlStyles as st, Message, OptionalDate, Tag } from '../components/dl-ui';
import { saveDriverDetails, useDelivery } from '../data/delivery';
import { agreementLines, currentAgreement, waitingAgreement } from '../data/pay-logic';

export function DriverProfileScreen() {
  const d = useDelivery();
  const me = useCurrentEmployee();
  const contractor = isContractor(me);
  const driver = d.drivers.find((x) => x.employeeId === me?.id) ?? null;
  const agreed = me ? currentAgreement(d.agreements, me.id) : null;
  const waiting = me ? waitingAgreement(d.agreements, me.id) : null;
  const van = d.vans.find((v) => v.id === driver?.vanId) ?? null;
  const cards = d.fuelCards.filter((c) => c.employeeId === me?.id);

  const [licence, setLicence] = useState('');
  const [licenceClass, setLicenceClass] = useState('');
  const [expiry, setExpiry] = useState<string | null>(null);
  const [etagProvider, setEtagProvider] = useState('');
  const [etag, setEtag] = useState('');
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  // Fill the form once the data has loaded (once only).
  if (!(ready || !driver)) {
    setLicence(driver.licenceNumber);
    setLicenceClass(driver.licenceClass);
    setExpiry(driver.licenceExpiry);
    setEtagProvider(driver.etagProvider);
    setEtag(driver.etagNumber);
    setReady(true);
  }

  const sections = ACCOUNT_SECTIONS.filter((s) => s.id !== 'availability' && s.id !== 'notifications');

  return (
    <OwnerScreen>
      <PageHeader title="Profile" subtitle={`${me ? `${me.firstName} ${me.lastName}` : ''} · ${contractor ? 'Subcontractor' : 'Employee'}`} />
      <Message text={message?.text ?? null} tone={message?.tone} />

      <Card title="My pay agreement" icon={DlIcons.money} right={waiting ? <Tag text="New one to accept" tone="info" /> : agreed ? <Tag text="Accepted" tone="success" /> : <Tag text="Not sent yet" tone="warning" />}>
        {agreed ? (
          agreementLines(agreed).map((l) => (
            <Text key={l} style={st.body}>
              • {l}
            </Text>
          ))
        ) : (
          <Text style={st.muted}>Your employer hasn’t sent your pay agreement yet.</Text>
        )}
        {waiting ? <Button label="Read the new agreement" onPress={() => expoRouter.push('/delivery/home' as Href)} /> : null}
      </Card>

      <Card title="Driver details" icon={DlIcons.doc}>
        <FormField label="Driver’s licence number">
          <TextField value={licence} onChangeText={setLicence} autoCapitalize="characters" maxLength={30} accessibilityLabel="Licence number" />
        </FormField>
        <FormField label="Licence class">
          <TextField value={licenceClass} onChangeText={setLicenceClass} autoCapitalize="characters" maxLength={10} accessibilityLabel="Licence class" />
        </FormField>
        <FormField label="Licence expiry">
          <OptionalDate label="Licence expiry" value={expiry} onChange={setExpiry} />
        </FormField>
        <FormField label="E-tag provider">
          <TextField value={etagProvider} onChangeText={setEtagProvider} maxLength={40} placeholder="e.g. Linkt" accessibilityLabel="E-tag provider" />
        </FormField>
        <FormField label="E-tag number">
          <TextField value={etag} onChangeText={setEtag} maxLength={40} accessibilityLabel="E-tag number" />
        </FormField>
        <Button
          variant="secondary"
          label="Save"
          disabled={!me || d.sample}
          onPress={async () => {
            const err = await saveDriverDetails(me!.id, { licenceNumber: licence, licenceClass, licenceExpiry: expiry, etagProvider, etagNumber: etag });
            setMessage(err ? { text: err, tone: 'error' } : { text: 'Saved.', tone: 'ok' });
          }}
        />
      </Card>

      <Card title="Van & fuel cards" icon={DlIcons.truck}>
        <Text style={st.body}>{van ? `${van.name}${van.rego ? ` · ${van.rego}` : ''}` : 'No van set. Choose one when you clock in.'}</Text>
        {cards.length ? cards.map((c) => <Text key={c.id} style={st.muted}>{`${c.provider || 'Fuel card'} •••• ${c.last4}${c.expiry ? ` · exp ${c.expiry}` : ''}`}</Text>) : <Text style={st.muted}>No fuel card. Add one in Fuel & tolls.</Text>}
      </Card>

      <Card>
        <ActionRow icon={DlIcons.shield} label="Report an incident" onPress={() => expoRouter.push('/delivery/report-incident' as Href)} />
        <ActionRow icon={{ ios: 'envelope.fill', android: 'mail', web: 'mail' }} label="Messages" onPress={() => expoRouter.push(myMessagesHref())} showDivider />
        {contractor ? <ActionRow icon={DlIcons.doc} label="Paid invoices" onPress={() => expoRouter.push('/delivery/paid' as Href)} showDivider /> : null}
        {contractor ? <ActionRow icon={DlIcons.shield} label="My insurance" onPress={() => router.push('/insurance' as Href)} showDivider /> : null}
        {!contractor ? <ActionRow icon={DlIcons.calendar} label="My leave" onPress={() => router.push('/my-leave' as Href)} showDivider /> : null}
        {sections.map((s) => (
          <ActionRow key={s.id} icon={s.icon} label={s.title} onPress={() => router.push((s.href ?? { pathname: '/account/[section]', params: { section: s.id } }) as Href)} showDivider />
        ))}
      </Card>

      <EmployeeLegalCard />
      <Card>
        <ActionRow
          icon={{ ios: 'rectangle.portrait.and.arrow.right', android: 'logout', web: 'logout' }}
          label="Log Out"
          onPress={async () => {
            await logOut();
            router.replace('/');
          }}
        />
      </Card>
      {/* Permanently deletes this account (asks twice first). */}
      <DeleteAccountButton audience="employee" />
    </OwnerScreen>
  );
}
