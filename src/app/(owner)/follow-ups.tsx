import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { FormField, OptionSheet, TextField } from '@/components/owner/form';
import { Segmented } from '@/components/owner/invoices-ui';
import { Button, Card, EmptyState, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { emailAccounts, useConnectedAccounts, useRefreshConnectedAccountsOnFocus } from '@/data/connected-accounts';
import { loadClientList, useClientList } from '@/data/clients';
import {
  deleteRule,
  FOLLOW_UP_TAGS,
  loadFollowUpRules,
  newRule,
  previewRule,
  ruleLabel,
  saveRule,
  setRuleEnabled,
  useFollowUpRules,
  WAIT_UNITS,
  type FollowUpDraft,
} from '@/data/follow-ups';
import { useJobs } from '@/data/jobs';
import { router } from '@/lib/nav';

type Note = { tone: 'ok' | 'error'; text: string } | null;

// More › Follow-up reminders (service businesses): "6 months after a Pressure
// washing job, email this message". Sent by NexGain from your connected Gmail /
// Outlook at about 9 am, only to clients who agreed to reminders and offers, never
// to anyone who unsubscribed or has had (or booked) the same job again.
export default function FollowUpsScreen() {
  const rules = useFollowUpRules();
  const accounts = emailAccounts(useConnectedAccounts());
  const [editing, setEditing] = useState<FollowUpDraft | null>(null);
  const [note, setNote] = useState<Note>(null);
  useRefreshConnectedAccountsOnFocus();

  useFocusEffect(
    useCallback(() => {
      loadFollowUpRules().catch(() => {});
      loadClientList().catch(() => {});
    }, []),
  );

  async function toggle(id: string, on: boolean) {
    setNote(null);
    const error = await setRuleEnabled(id, on);
    setNote(error ? { tone: 'error', text: error } : { tone: 'ok', text: on ? 'Turned on. NexGain sends these by itself from now on.' : 'Turned off.' });
  }

  if (editing) {
    return (
      <OwnerScreen>
        <PageHeader onBack={() => setEditing(null)} title={editing.id ? 'Edit reminder' : 'New reminder'} />
        <RuleEditor
          draft={editing}
          onSaved={(text) => {
            setEditing(null);
            setNote({ tone: 'ok', text });
          }}
          onCancel={() => setEditing(null)}
        />
      </OwnerScreen>
    );
  }

  return (
    <OwnerScreen>
      <PageHeader
        onBack={() => goBack()}
        title="Follow-up reminders"
        subtitle="Bring clients back: e.g. 1 year after a pressure wash, email them an offer to book again."
      />
      {note && <Text style={[styles.note, note.tone === 'error' ? styles.error : styles.ok]}>{note.text}</Text>}

      {accounts.length === 0 && (
        <Card>
          <Text style={styles.warn}>Connect your Gmail or Outlook first: follow-up reminders are sent from your own email address.</Text>
          <Button label="Go to Integrations" variant="secondary" onPress={() => router.navigate('/integrations')} />
        </Card>
      )}

      <Button label="New follow-up reminder" icon={{ ios: 'plus', android: 'add', web: 'add' }} onPress={() => setEditing(newRule())} />

      {rules === null ? null : rules.length === 0 ? (
        <Card>
          <EmptyState icon={OwnerIcons.bell} message="No follow-up reminders yet. Tap New follow-up reminder to set one up." />
        </Card>
      ) : (
        <Card title="Your reminders" icon={OwnerIcons.bell}>
          {rules.map((r, i) => (
            <View key={r.id} style={[styles.rule, i > 0 && styles.divider]}>
              <Pressable onPress={() => setEditing({ ...r })} accessibilityRole="button" style={styles.flex}>
                <Text style={styles.ruleTitle}>{ruleLabel(r)}</Text>
                <Text style={styles.muted}>
                  Email{r.discount ? ` · ${r.discount}` : ''}
                  {r.offerDays ? ` · book within ${r.offerDays} days` : ''}
                </Text>
                <Text style={styles.link}>Edit and preview</Text>
              </Pressable>
              <View style={styles.switchBox}>
                <Switch
                  value={r.enabled}
                  onValueChange={(on) => toggle(r.id, on)}
                  trackColor={{ true: C.accent, false: C.border }}
                  accessibilityLabel={`${ruleLabel(r)}: ${r.enabled ? 'on' : 'off'}`}
                />
                <Text style={styles.small}>{r.enabled ? 'On' : 'Off'}</Text>
              </View>
            </View>
          ))}
        </Card>
      )}

      <Card title="How it works" icon={OwnerIcons.info}>
        <Text style={styles.muted}>
          • Sent by email at about 9 am, once per job, to clients marked “Happy to receive reminders and offers”.{'\n'}• Not sent if the client
          unsubscribed, or has had or booked the same service again since.{'\n'}• Every email ends with your business details and an unsubscribe
          link (Spam Act).{'\n'}• Each one is listed on the client’s page under Reminders and offers.
        </Text>
      </Card>
    </OwnerScreen>
  );
}

function RuleEditor({ draft, onSaved, onCancel }: { draft: FollowUpDraft; onSaved: (text: string) => void; onCancel: () => void }) {
  const business = useBusiness();
  const jobs = useJobs();
  const clients = useClientList() ?? [];
  const [d, setD] = useState<FollowUpDraft>(draft);
  const [amountText, setAmountText] = useState(String(draft.waitAmount));
  const [offerText, setOfferText] = useState(draft.offerDays === null ? '' : String(draft.offerDays));
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The services: the business's own list, plus any service already on a job.
  const services = [...new Set([...(business?.services ?? []), ...jobs.map((j) => j.serviceType).filter(Boolean)].map((s) => s.trim()).filter(Boolean))];
  const sample = clients.find((c) => c.marketingConsent && !c.unsubscribedAt)?.name || clients[0]?.name || 'Sam Smith';
  const preview = previewRule(d, sample);
  const set = (changes: Partial<FollowUpDraft>) => setD((x) => ({ ...x, ...changes }));

  async function save(enabled: boolean) {
    const waitAmount = Number.parseInt(amountText, 10);
    const offerDays = offerText.trim() ? Number.parseInt(offerText, 10) : null;
    const next = { ...d, waitAmount: Number.isNaN(waitAmount) ? 0 : waitAmount, offerDays: offerDays === null || Number.isNaN(offerDays) ? null : offerDays, enabled };
    setBusy(true);
    setError(null);
    const problem = await saveRule(next);
    setBusy(false);
    if (problem) return setError(problem);
    onSaved(enabled ? 'Saved and turned on. NexGain sends these by itself from now on.' : 'Saved (off). Turn it on when you’re happy with it.');
  }

  async function remove() {
    if (!d.id) return onCancel();
    const problem = await deleteRule(d.id);
    if (problem) return setError(problem);
    onSaved('Deleted.');
  }

  return (
    <>
      <Card title="When" icon={OwnerIcons.clock}>
        <FormField label="After this service">
          <Pressable onPress={() => setPicking(true)} accessibilityRole="button" style={styles.picker}>
            <Text style={d.service ? styles.value : styles.placeholder}>{d.service || 'Choose a service'}</Text>
          </Pressable>
        </FormField>
        {services.length === 0 && (
          <TextField value={d.service} onChangeText={(service) => set({ service })} placeholder="Type the service, e.g. Pressure washing" maxLength={100} />
        )}
        <FormField label="How long after the job is completed">
          <TextField value={amountText} onChangeText={setAmountText} keyboardType="number-pad" maxLength={3} accessibilityLabel="How many" />
        </FormField>
        <Segmented options={WAIT_UNITS} value={d.waitUnit} onChange={(waitUnit) => set({ waitUnit })} />
      </Card>

      <Card title="Message" icon={OwnerIcons.receipt}>
        <FormField label="Subject">
          <TextField value={d.subject} onChangeText={(subject) => set({ subject })} maxLength={200} />
        </FormField>
        <FormField label="Email">
          <TextField value={d.message} onChangeText={(message) => set({ message })} multiline maxLength={5000} style={styles.message} />
        </FormField>
        <Text style={styles.muted}>Fill-ins you can use: {FOLLOW_UP_TAGS.join('  ')}</Text>
        <FormField label="Offer (optional), e.g. 10% off">
          <TextField value={d.discount} onChangeText={(discount) => set({ discount })} placeholder="10% off" maxLength={100} />
        </FormField>
        <FormField label="Book within how many days (optional)">
          <TextField value={offerText} onChangeText={setOfferText} keyboardType="number-pad" placeholder="14" maxLength={3} />
        </FormField>
      </Card>

      <Card title="Preview" icon={OwnerIcons.info}>
        <Text style={styles.muted}>What {sample.split(' ')[0]} would get today:</Text>
        <View style={styles.preview}>
          <Text style={styles.previewSubject}>{preview.subject}</Text>
          <Text style={styles.previewBody}>{preview.body}</Text>
        </View>
      </Card>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button label={busy ? 'Saving…' : 'Save and turn on'} onPress={() => save(true)} disabled={busy} />
      <Button label="Save (keep it off)" variant="secondary" onPress={() => save(false)} disabled={busy} />
      <Pressable onPress={d.id ? remove : onCancel} accessibilityRole="button" style={styles.deleteRow} hitSlop={6}>
        <Text style={styles.delete}>{d.id ? 'Delete this reminder' : 'Cancel'}</Text>
      </Pressable>

      <OptionSheet
        visible={picking}
        title="After which service?"
        options={services}
        value={d.service || null}
        onSelect={(service) => set({ service })}
        onClose={() => setPicking(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  note: { fontSize: 14, lineHeight: 20 },
  ok: { color: C.success },
  error: { color: C.danger, fontSize: 14 },
  warn: { color: C.warning, fontSize: 15, lineHeight: 21, fontWeight: '600' },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  small: { color: C.textSecondary, fontSize: 12 },
  link: { color: C.accent, fontSize: 14, fontWeight: '600', marginTop: 2 },
  rule: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three },
  ruleTitle: { color: C.text, fontSize: 16, fontWeight: '600' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  flex: { flex: 1 },
  switchBox: { alignItems: 'center', gap: 2 },
  picker: { borderWidth: 1, borderColor: C.border, borderRadius: Radius.medium, paddingHorizontal: Spacing.three, minHeight: 48, justifyContent: 'center' },
  value: { color: C.text, fontSize: 16 },
  placeholder: { color: C.textMuted, fontSize: 16 },
  message: { minHeight: 180, textAlignVertical: 'top' },
  preview: { gap: Spacing.two, padding: Spacing.three, borderRadius: Radius.medium, backgroundColor: C.surfaceRaised },
  previewSubject: { color: C.text, fontSize: 16, fontWeight: '700' },
  previewBody: { color: C.text, fontSize: 15, lineHeight: 22 },
  deleteRow: { alignItems: 'center', paddingVertical: Spacing.three },
  delete: { color: C.danger, fontSize: 15, fontWeight: '600' },
});
