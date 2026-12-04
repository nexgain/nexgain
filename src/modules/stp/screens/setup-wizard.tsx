// STP setup (owner, Australia only): 5 short screens, shown after sign-up and
// from Payroll > Payroll Settings > Single Touch Payroll. "Set up later" saves
// where they got to; nothing is sent to the ATO while setting up.
//   1. What STP is
//   2. Business details (ABN, legal name, branch, contact person)
//   3. Connect NexGain to the ATO (Software ID + notify the ATO)
//   4. Check employees' details
//   5. Done
import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { FormField, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { useEmployees } from '@/data/employees';
import { systemLink } from '@/components/leave/links';
import { router } from '@/lib/nav';

import { isValidAbn } from '../shared';
import { createSsid, isStpBusiness, isStpEmployee, loadStp, missingStpDetails, saveStpSettings, stpInfo, useStp } from '../store';
import { Note, openStp, Tick, stpStyles as s } from '../components/ui';

const STEPS = 5;

export function StpSetupScreen() {
  const business = useBusiness();
  const stp = useStp();
  useEffect(() => {
    loadStp();
  }, []);
  if (business && !isStpBusiness(business)) return <Redirect href={systemLink('/payroll') as never} />;
  if (!stp.loaded) {
    return (
      <OwnerScreen>
        <ActivityIndicator color={C.accent} />
      </OwnerScreen>
    );
  }
  return <Wizard key={stp.settings ? 'saved' : 'new'} />;
}

function Wizard() {
  const business = useBusiness();
  const stp = useStp();
  const employees = useEmployees();
  const saved = stp.settings;
  const [step, setStep] = useState(Math.min(saved?.setupStep ?? 1, STEPS));
  const [abn, setAbn] = useState(saved?.abn || business?.abn || '');
  const [legalName, setLegalName] = useState(saved?.legalName || business?.businessName || '');
  const [branch, setBranch] = useState(saved?.branch || '001');
  const [contactName, setContactName] = useState(saved?.contactName || business?.ownerName || '');
  const [contactPhone, setContactPhone] = useState(saved?.contactPhone || business?.phone || '');
  const [contactEmail, setContactEmail] = useState(saved?.contactEmail || business?.businessEmail || business?.email || '');
  const [notified, setNotified] = useState(!!saved?.atoNotifiedAt);
  const [ssp, setSsp] = useState<{ name: string; abn: string; mode: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (step === 3) stpInfo().then((r) => r.data && setSsp(r.data.ssp));
  }, [step]);

  const staff = employees.filter((e) => isStpEmployee(e) && !e.deletedAt && e.status !== 'inactive');
  const missing = staff.filter((e) => missingStpDetails(e, stp.employees.find((r) => r.employeeId === e.id)).length > 0);

  async function later() {
    setBusy(true);
    await saveStpSettings({ setupStep: step });
    setBusy(false);
    goBack(systemLink('/payroll') as never);
  }

  async function next() {
    setError(null);
    if (step === 2) {
      if (!isValidAbn(abn)) return setError('That ABN isn’t valid. Check the 11 digits.');
      if (!legalName.trim()) return setError('Add your legal business name (as registered with the ABR).');
      if (!/^\d{1,3}$/.test(branch.trim())) return setError('The branch number is 1 to 3 digits (most businesses use 001).');
      if (!contactName.trim() || !contactPhone.trim() || !/@/.test(contactEmail)) return setError('Add the contact person’s name, phone and email.');
    }
    if (step === 3 && (!saved?.ssid || !notified)) return setError('Get your Software ID and tick that you’ve given it to the ATO first.');
    setBusy(true);
    const changes = step === 2 ? { abn, legalName, branch, contactName, contactPhone, contactEmail } : {};
    const done = step === STEPS;
    const e = await saveStpSettings({
      ...changes,
      setupStep: Math.min(step + 1, STEPS),
      ...(step === 3 ? { atoNotifiedAt: saved?.atoNotifiedAt ?? new Date().toISOString() } : {}),
      ...(done ? { setupCompletedAt: saved?.setupCompletedAt ?? new Date().toISOString() } : {}),
    });
    setBusy(false);
    if (e) return setError(e);
    if (done) router.replace(systemLink('/stp') as never);
    else setStep(step + 1);
  }

  async function getSsid() {
    setBusy(true);
    setError(null);
    // The settings row needs the business details first.
    const e = await saveStpSettings({ setupStep: 3 });
    const r = e ? { error: e } : await createSsid();
    setBusy(false);
    if (r.error) setError(r.error);
  }

  return (
    <OwnerScreen>
      <PageHeader title="Set up Single Touch Payroll" subtitle={`Step ${step} of ${STEPS}`} onBack={() => (step > 1 ? setStep(step - 1) : goBack(systemLink('/payroll') as never))} />
      <View style={styles.progress} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: STEPS, now: step }}>
        <View style={[styles.progressFill, { width: `${(step / STEPS) * 100}%` }]} />
      </View>

      {step === 1 && (
        <Card title="What is Single Touch Payroll?" icon={OwnerIcons.info}>
          <Text style={s.text}>
            Single Touch Payroll (STP) means NexGain tells the ATO about each pay run: what you paid each employee, the tax you took out and the super they earned. The law says it has to be sent on or before each pay day.
          </Text>
          <Text style={s.text}>Your employees then see their pay and their income statement in myGov, so you don’t make payment summaries at the end of the year.</Text>
          <Text style={s.muted}>Only employees are reported (full-time, part-time, casual and salary). Contractors aren’t: they’re paid by invoice.</Text>
          <Text style={s.muted}>Setting up takes about 5 minutes. Nothing is sent to the ATO until you send your first pay run.</Text>
        </Card>
      )}

      {step === 2 && (
        <Card title="Your business details" icon={OwnerIcons.bank}>
          <Text style={s.muted}>These must match what the ATO has for your business.</Text>
          <FormField label="ABN">
            <TextField value={abn} onChangeText={setAbn} keyboardType="number-pad" placeholder="11 digits" accessibilityLabel="ABN" />
          </FormField>
          <FormField label="Legal business name">
            <TextField value={legalName} onChangeText={setLegalName} placeholder="As registered with the ABR" accessibilityLabel="Legal business name" />
          </FormField>
          <FormField label="Branch number">
            <TextField value={branch} onChangeText={setBranch} keyboardType="number-pad" placeholder="001" accessibilityLabel="Branch number" />
          </FormField>
          <Text style={s.muted}>Most businesses use 001. Only change it if the ATO gave you a different PAYG withholding branch.</Text>
          <FormField label="Contact person (for the ATO)">
            <TextField value={contactName} onChangeText={setContactName} placeholder="Full name" accessibilityLabel="Contact name" />
          </FormField>
          <FormField label="Contact phone">
            <TextField value={contactPhone} onChangeText={setContactPhone} keyboardType="phone-pad" accessibilityLabel="Contact phone" />
          </FormField>
          <FormField label="Contact email">
            <TextField value={contactEmail} onChangeText={setContactEmail} keyboardType="email-address" autoCapitalize="none" accessibilityLabel="Contact email" />
          </FormField>
        </Card>
      )}

      {step === 3 && (
        <Card title="Connect NexGain to the ATO" icon={OwnerIcons.bank}>
          <Text style={s.text}>
            NexGain sends your reports through a sending service provider (SSP){ssp?.name ? `: ${ssp.name}` : ''}. The ATO needs to know you’ve chosen NexGain, using your Software ID.
          </Text>
          {ssp?.mode === 'mock' ? <Note tone="warning" title="Test mode">NexGain is in test mode: this Software ID is a practice one, and nothing is sent to the ATO.</Note> : null}
          {stp.settings?.ssid ? (
            <View style={styles.idBox}>
              <Text style={s.muted}>Your Software ID</Text>
              <Text style={s.big} selectable>{stp.settings.ssid}</Text>
              <Button label="Copy" variant="secondary" onPress={() => Clipboard.setStringAsync(stp.settings!.ssid!)} />
            </View>
          ) : (
            <Button label={busy ? 'Getting your Software ID…' : 'Get my Software ID'} onPress={getSsid} disabled={busy} />
          )}
          <Text style={s.title}>Then tell the ATO (once):</Text>
          <Text style={s.text}>
            Log in to Online services for business, open Access Manager, choose “Manage software” and add NexGain{ssp?.name ? ` (through ${ssp.name}${ssp.abn ? `, ABN ${ssp.abn}` : ''})` : ''} with your Software ID. Or phone the ATO and give them the Software ID. Your tax agent can do this for you.
          </Text>
          <Tick label="I’ve given my Software ID to the ATO" checked={notified} onPress={() => setNotified(!notified)} />
        </Card>
      )}

      {step === 4 && (
        <Card title="Check your employees’ details" icon={OwnerIcons.people}>
          <Text style={s.text}>Each employee needs their legal name, date of birth, home address, start date and their TFN (or a reason there isn’t one).</Text>
          {missing.length === 0 ? (
            <Note tone="success">Everyone’s details are ready.</Note>
          ) : (
            <>
              <Note tone="warning" title={`${missing.length} ${missing.length === 1 ? 'employee needs' : 'employees need'} details`}>
                You can carry on and fix these before your first pay day. Employees can also fill these in themselves in the app.
              </Note>
              {missing.map((e, i) => (
                <View key={e.id} style={[s.listRow, i > 0 && s.divider]}>
                  <View style={s.flex}>
                    <Text style={s.title}>{`${e.firstName} ${e.lastName}`.trim()}</Text>
                    <Text style={s.muted}>Missing: {missingStpDetails(e, stp.employees.find((r) => r.employeeId === e.id)).join(', ').toLowerCase()}</Text>
                  </View>
                  <Button label="Fix" variant="secondary" onPress={() => openStp(`/stp/employee/${e.id}`)} />
                </View>
              ))}
            </>
          )}
        </Card>
      )}

      {step === 5 && (
        <Card title="You’re ready" icon={OwnerIcons.check}>
          <Text style={s.text}>From now on, on each pay day:</Text>
          <Text style={s.text}>1. Run payroll as usual: calculate, download the payment file, mark as paid.</Text>
          <Text style={s.text}>2. Tap “Send to ATO” on the pay run, check it, and send. NexGain tells you when the ATO accepts it.</Text>
          <Text style={s.muted}>At the end of June, NexGain reminds you to finalise the year (due 14 July).</Text>
        </Card>
      )}

      {error ? <Note tone="danger">{error}</Note> : null}
      <View style={s.buttons}>
        <Button label={step === STEPS ? 'Finish' : 'Continue'} onPress={next} disabled={busy} fill />
        {step < STEPS ? <Button label="Set up later" variant="secondary" onPress={later} disabled={busy} fill /> : null}
      </View>
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  progress: { height: 6, borderRadius: Radius.pill, backgroundColor: C.surfaceRaised, overflow: 'hidden' },
  progressFill: { height: 6, backgroundColor: C.accent },
  idBox: { gap: Spacing.two, padding: Spacing.three, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, alignItems: 'flex-start' },
});
