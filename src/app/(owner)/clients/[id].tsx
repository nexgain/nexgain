import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Badge, Button, Card, EmptyState, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader, StatCard, StatGrid } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { loadClientList, loadClientMessages, updateClient, useClientList, useClients, type ClientMessage } from '@/data/clients';
import { formatShortDate } from '@/data/employee-roster';
import { displayStatus, docTotals, useDocs, type SalesDoc } from '@/data/invoices';
import { useJobs, type Job } from '@/data/jobs';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { supabase } from '@/lib/supabase';

type Note = { tone: 'ok' | 'error'; text: string } | null;
type ReportInfo = { notes: string; photos: string[] };

/** A job's invoice (made from its quote), else its quote, for the amount and Paid / Unpaid. */
function moneyFor(job: Job, docs: SalesDoc[]) {
  const invoice = job.quoteId ? docs.filter((d) => d.kind === 'invoice' && d.sourceQuoteId === job.quoteId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] : undefined;
  const quote = job.quoteId ? docs.find((d) => d.id === job.quoteId) : undefined;
  const doc = invoice ?? quote;
  if (!doc) return { amount: null as number | null, label: 'No invoice', paid: false };
  const amount = docTotals(doc.items, doc.gstRate).total;
  if (!invoice) return { amount, label: 'Quoted (no invoice yet)', paid: false };
  const status = displayStatus(invoice);
  return { amount, label: status === 'Paid' ? `Paid · ${invoice.number}` : `${status === 'Overdue' ? 'Overdue' : 'Unpaid'} · ${invoice.number}`, paid: status === 'Paid' };
}

// More › Clients › a client: contact details (editable), notes, "happy to receive
// reminders and offers", every job (with the staff report's notes and photos),
// totals, and the follow-up reminders sent to them.
export default function ClientScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const summary = useClientList()?.find((c) => c.id === id);
  const record = useClients().find((c) => c.id === id);
  const client = summary ?? record ?? null;
  const docs = useDocs();
  const jobs = useJobs()
    .filter((j) => j.clientId === id && j.status !== 'cancelled')
    .sort((a, b) => (b.completedAt ?? b.startsAt).localeCompare(a.completedAt ?? a.startsAt));
  const [editing, setEditing] = useState(false);
  const [messages, setMessages] = useState<ClientMessage[]>([]);
  const [reports, setReports] = useState<Map<string, ReportInfo>>(new Map());
  const [note, setNote] = useState<Note>(null);

  useFocusEffect(
    useCallback(() => {
      loadClientList().catch(() => {});
      if (id) loadClientMessages(id).then(setMessages).catch(() => {});
    }, [id]),
  );

  // Staff job reports for these jobs (matched by the day and job title): notes and photos.
  const jobKeys = jobs.map((j) => `${j.date}|${j.title}`).join('§');
  useEffect(() => {
    if (!jobs.length) return;
    let cancelled = false;
    (async () => {
      const days = [...new Set(jobs.map((j) => j.date))];
      const { data } = await supabase.from('job_reports').select('shift_date, job_title, notes, photos').in('shift_date', days);
      const found = new Map<string, ReportInfo>();
      for (const r of (data ?? []) as { shift_date: string; job_title: string | null; notes: string | null; photos: string[] | null }[]) {
        const job = jobs.find((j) => j.date === r.shift_date && (!r.job_title || r.job_title === j.title));
        if (!job) continue;
        const paths = r.photos ?? [];
        let urls: string[] = [];
        if (paths.length) {
          const { data: signed } = await supabase.storage.from('employee-documents').createSignedUrls(paths, 3600);
          urls = (signed ?? []).map((s) => s.signedUrl).filter((u): u is string => !!u);
        }
        const prev = found.get(job.id);
        found.set(job.id, { notes: [prev?.notes, r.notes].filter(Boolean).join('\n'), photos: [...(prev?.photos ?? []), ...urls] });
      }
      if (!cancelled) setReports(found);
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
    // Reload when the client's jobs change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobKeys]);

  if (!client) {
    return (
      <OwnerScreen>
        <PageHeader onBack={() => goBack('/clients' as Href)} title="Client" />
        <Card>
          <EmptyState icon={OwnerIcons.people} message="This client can’t be found." />
        </Card>
      </OwnerScreen>
    );
  }

  const money = jobs.map((j) => moneyFor(j, docs));
  const totalSpent = summary?.totalSpent ?? money.filter((m) => m.paid).reduce((s, m) => s + (m.amount ?? 0), 0);
  const unsubscribed = !!client.unsubscribedAt;

  async function setConsent(on: boolean) {
    setNote(null);
    const error = await updateClient(client!.id, { marketingConsent: on });
    setNote(error ? { tone: 'error', text: error } : { tone: 'ok', text: on ? 'Saved: they’re happy to receive reminders and offers.' : 'Saved: no reminders or offers.' });
  }

  return (
    <OwnerScreen>
      <PageHeader
        onBack={() => goBack('/clients' as Href)}
        title={client.name || 'Client'}
        right={unsubscribed ? <Badge label="Unsubscribed" tone="neutral" /> : client.marketingConsent ? <Badge label="Offers: yes" tone="success" /> : undefined}
      />
      {note && <Text style={[styles.note, note.tone === 'error' ? styles.error : styles.ok]}>{note.text}</Text>}

      <StatGrid columns={2}>
        <StatCard icon={OwnerIcons.receipt} label="Jobs" value={String(jobs.length)} change={null} changeLabel="done or booked" />
        <StatCard icon={OwnerIcons.money} label="Total spent" value={formatMoney(totalSpent)} change={null} changeLabel="paid invoices" />
      </StatGrid>

      {editing ? (
        <EditClient client={client} onDone={() => setEditing(false)} />
      ) : (
        <Card title="Contact details" icon={OwnerIcons.people}>
          <Detail label="Email" value={client.email} />
          <Detail label="Phone" value={client.phone} />
          <Detail label="Address" value={client.address} />
          {client.notes ? <Detail label="Notes" value={client.notes} /> : null}
          <Button label="Edit details and notes" variant="secondary" onPress={() => setEditing(true)} />
        </Card>
      )}

      <Card title="Reminders and offers" icon={OwnerIcons.bell}>
        {unsubscribed ? (
          <Text style={styles.muted}>
            {client.name || 'This client'} unsubscribed on {formatShortDate(new Date(client.unsubscribedAt!))}. NexGain will never send them reminders or offers again.
          </Text>
        ) : (
          <SwitchRow
            label="Happy to receive reminders and offers"
            hint="Only turn this on if the client agreed (Spam Act). Every email has an unsubscribe link."
            value={!!client.marketingConsent}
            onChange={setConsent}
          />
        )}
        {messages.length === 0 ? (
          <Text style={styles.muted}>No follow-up reminders yet.</Text>
        ) : (
          messages.map((m, i) => (
            <View key={m.id} style={[styles.message, i > 0 && styles.divider]}>
              <Text style={styles.label}>
                {formatShortDate(new Date(m.createdAt))} · {m.ruleLabel}
              </Text>
              <Text style={[styles.muted, m.status === 'sent' ? styles.ok : m.status === 'failed' ? styles.error : null]}>
                {m.status === 'sent' ? `Sent to ${m.sentTo}` : m.status === 'sending' ? 'Sending…' : m.status === 'failed' ? `Couldn’t send: ${m.reason}` : `Not sent: ${m.reason}`}
              </Text>
            </View>
          ))
        )}
      </Card>

      <Card title="Jobs" icon={OwnerIcons.calendar}>
        {jobs.length === 0 ? (
          <Text style={styles.muted}>No jobs yet.</Text>
        ) : (
          jobs.map((j, i) => {
            const m = money[i];
            const report = reports.get(j.id);
            return (
              <Pressable
                key={j.id}
                onPress={() => router.push({ pathname: '/job/[id]', params: { id: j.id } } as Href)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.job, i > 0 && styles.divider, pressed && styles.pressed]}>
                <View style={styles.jobTop}>
                  <View style={styles.flex}>
                    <Text style={styles.jobTitle}>{j.title}</Text>
                    <Text style={styles.muted}>
                      {formatShortDate(new Date(j.completedAt ?? j.startsAt))}
                      {j.serviceType ? ` · ${j.serviceType}` : ''}
                      {j.status === 'completed' ? '' : ` · ${j.status === 'scheduled' || j.status === 'assigned' ? 'Booked' : 'In progress'}`}
                    </Text>
                  </View>
                  <View style={styles.right}>
                    <Text style={styles.amount}>{m.amount !== null ? formatMoney(m.amount) : '—'}</Text>
                    <Text style={[styles.small, m.paid ? styles.ok : styles.muted]}>{m.label}</Text>
                  </View>
                  <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={12} />
                </View>
                {j.description ? <Text style={styles.body}>{j.description}</Text> : null}
                {j.notes ? <Text style={styles.muted}>Notes: {j.notes}</Text> : null}
                {report?.notes ? <Text style={styles.muted}>Staff report: {report.notes}</Text> : null}
                {report?.photos.length ? (
                  <View style={styles.photos}>
                    {report.photos.slice(0, 6).map((uri) => (
                      <Image key={uri} source={{ uri }} style={styles.photo} accessibilityLabel="Job photo" />
                    ))}
                  </View>
                ) : null}
              </Pressable>
            );
          })
        )}
      </Card>
    </OwnerScreen>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detail}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value || '—'}</Text>
    </View>
  );
}

function EditClient({ client, onDone }: { client: { id: string; name: string; email: string; phone: string; address: string; notes?: string }; onDone: () => void }) {
  const [name, setName] = useState(client.name);
  const [email, setEmail] = useState(client.email);
  const [phone, setPhone] = useState(client.phone);
  const [address, setAddress] = useState(client.address);
  const [notes, setNotes] = useState(client.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!name.trim()) return setError('Type the client’s name.');
    setBusy(true);
    const problem = await updateClient(client.id, { name, email, phone, address, notes });
    setBusy(false);
    if (problem) return setError(problem);
    onDone();
  }

  return (
    <Card title="Edit client" icon={OwnerIcons.people}>
      <FormField label="Name">
        <TextField value={name} onChangeText={setName} maxLength={200} />
      </FormField>
      <FormField label="Email">
        <TextField value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" maxLength={200} />
      </FormField>
      <FormField label="Phone">
        <TextField value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={30} />
      </FormField>
      <FormField label="Address">
        <TextField value={address} onChangeText={setAddress} maxLength={300} />
      </FormField>
      <FormField label="Notes">
        <TextField value={notes} onChangeText={setNotes} multiline placeholder="e.g. Gate code 1234, dog in the backyard" maxLength={5000} style={styles.notes} />
      </FormField>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.buttons}>
        <View style={styles.flex}>
          <Button label="Cancel" variant="secondary" onPress={onDone} fill />
        </View>
        <View style={styles.flex}>
          <Button label={busy ? 'Saving…' : 'Save'} onPress={save} disabled={busy} fill />
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  note: { fontSize: 14, lineHeight: 20 },
  ok: { color: C.success },
  error: { color: C.danger, fontSize: 14 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  small: { fontSize: 13 },
  label: { color: C.textSecondary, fontSize: 13, fontWeight: '600' },
  value: { color: C.text, fontSize: 16 },
  body: { color: C.text, fontSize: 15, lineHeight: 21 },
  detail: { gap: 2, paddingVertical: Spacing.one },
  message: { gap: 2, paddingVertical: Spacing.two },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  job: { gap: Spacing.one, paddingVertical: Spacing.three },
  jobTop: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  jobTitle: { color: C.text, fontSize: 16, fontWeight: '600' },
  right: { alignItems: 'flex-end', gap: 2 },
  amount: { color: C.text, fontSize: 16, fontWeight: '600' },
  flex: { flex: 1 },
  pressed: { opacity: 0.6 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, marginTop: Spacing.one },
  photo: { width: 72, height: 72, borderRadius: Radius.medium, backgroundColor: C.surfaceRaised },
  notes: { minHeight: 90, textAlignVertical: 'top' },
  buttons: { flexDirection: 'row', gap: Spacing.two },
});
