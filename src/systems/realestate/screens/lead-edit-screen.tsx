// NexGain Real Estate: add or edit a lead (/realestate/lead/new or /<id>).
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { SelectBox } from '@/components/owner/employee-ui';
import { FormField, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';

import { OptionalDate } from '../components/optional-date';
import { reStyles as s } from '../components/re-ui';
import { dayKey } from '../data/numbers';
import { deleteLead, LEAD_KIND_LABEL, LEAD_STATUS_LABEL, saveLead, useRealEstate, type Lead, type LeadDraft, type LeadKind, type LeadStatus } from '../data/realestate';

const KINDS = Object.keys(LEAD_KIND_LABEL) as LeadKind[];
const STATUSES = Object.keys(LEAD_STATUS_LABEL) as LeadStatus[];

export function LeadEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const re = useRealEstate();
  const existing = re.leads.find((l) => l.id === id) ?? null;
  if (id !== 'new' && !existing) {
    return (
      <OwnerScreen>
        <PageHeader title="Lead" onBack={() => goBack('/realestate/leads' as never)} />
        <Text style={s.muted}>{re.loaded ? 'This lead wasn’t found.' : 'Loading…'}</Text>
      </OwnerScreen>
    );
  }
  return <Form key={existing?.id ?? 'new'} existing={existing} />;
}

function Form({ existing }: { existing: Lead | null }) {
  const re = useRealEstate();
  const agency = re.settings.mode === 'agency';
  const [d, setD] = useState<LeadDraft>(
    existing
      ? { ...existing }
      : { id: null, agentId: null, listingId: null, name: '', phone: '', email: '', kind: 'buyer', wants: '', status: 'new', followUpDays: 3, nextFollowUp: dayKey(new Date()), notes: '' },
  );
  const [days, setDays] = useState(String(d.followUpDays));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (changes: Partial<LeadDraft>) => setD((x) => ({ ...x, ...changes }));
  const openListings = re.listings.filter((l) => l.stage !== 'withdrawn');

  async function save() {
    setError(null);
    if (!d.name.trim()) return setError('Enter their name.');
    if (!d.phone.trim() && !d.email.trim()) return setError('Add a phone number or an email so you can follow up.');
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 90) return setError('Follow up every 1 to 90 days.');
    setBusy(true);
    const r = await saveLead({ ...d, followUpDays: n });
    setBusy(false);
    if (r.error) return setError(r.error);
    goBack('/realestate/leads' as never);
  }

  async function remove() {
    if (!existing) return;
    setConfirmDelete(false);
    const e = await deleteLead(existing.id);
    if (e) return setError(e);
    goBack('/realestate/leads' as never);
  }

  return (
    <OwnerScreen>
      <PageHeader title={existing ? existing.name : 'Add lead'} onBack={() => goBack('/realestate/leads' as never)} />
      <Card title="Who" icon={OwnerIcons.people}>
        <FormField label="Name">
          <TextField value={d.name} onChangeText={(t) => set({ name: t })} accessibilityLabel="Name" />
        </FormField>
        <View style={styles.pair}>
          <FormField label="Phone" style={styles.flex}>
            <TextField value={d.phone} onChangeText={(t) => set({ phone: t })} keyboardType="phone-pad" accessibilityLabel="Phone" />
          </FormField>
          <FormField label="Email" style={styles.flex}>
            <TextField value={d.email} onChangeText={(t) => set({ email: t })} keyboardType="email-address" autoCapitalize="none" accessibilityLabel="Email" />
          </FormField>
        </View>
        <Text style={styles.label}>They are a</Text>
        <View style={styles.chips}>
          {KINDS.map((k) => (
            <Pressable key={k} onPress={() => set({ kind: k })} accessibilityRole="radio" accessibilityState={{ selected: d.kind === k }} style={[styles.chip, d.kind === k && styles.chipOn]}>
              <Text style={[styles.chipText, d.kind === k && styles.chipTextOn]}>{LEAD_KIND_LABEL[k]}</Text>
            </Pressable>
          ))}
        </View>
        <FormField label="What they want">
          <TextField value={d.wants} onChangeText={(t) => set({ wants: t })} placeholder="e.g. 3 bed house in Ashgrove under $1.2m" accessibilityLabel="What they want" />
        </FormField>
        {openListings.length > 0 ? (
          <FormField label="Property they attended or asked about">
            <SelectBox
              label="Property"
              value={d.listingId}
              options={['', ...openListings.map((l) => l.id)]}
              display={(v) => (v ? (openListings.find((l) => l.id === v)?.address ?? v) : 'None')}
              onChange={(v) => set({ listingId: v || null })}
            />
          </FormField>
        ) : null}
        {agency && re.agents.length > 0 ? (
          <FormField label="Agent">
            <SelectBox
              label="Agent"
              value={d.agentId}
              options={['', ...re.agents.filter((a) => a.active).map((a) => a.id)]}
              display={(v) => (v ? (re.agents.find((a) => a.id === v)?.name ?? v) : 'Me')}
              onChange={(v) => set({ agentId: v || null })}
            />
          </FormField>
        ) : null}
      </Card>

      <Card title="Follow-up" icon={OwnerIcons.bell}>
        <Text style={styles.label}>Status</Text>
        <View style={styles.chips}>
          {STATUSES.map((st) => (
            <Pressable key={st} onPress={() => set({ status: st })} accessibilityRole="radio" accessibilityState={{ selected: d.status === st }} style={[styles.chip, d.status === st && styles.chipOn]}>
              <Text style={[styles.chipText, d.status === st && styles.chipTextOn]}>{LEAD_STATUS_LABEL[st]}</Text>
            </Pressable>
          ))}
        </View>
        <FormField label="Next follow-up">
          <OptionalDate label="Next follow-up" value={d.nextFollowUp} onChange={(nextFollowUp) => set({ nextFollowUp })} />
        </FormField>
        <FormField label="Follow up again every (days)">
          <TextField value={days} onChangeText={(t) => setDays(t.replace(/\D/g, ''))} keyboardType="number-pad" accessibilityLabel="Follow-up days" />
        </FormField>
        <Text style={s.muted}>Each time you tap “Called / emailed”, the next follow-up moves on by this many days. You get a reminder each morning for anyone due.</Text>
        <FormField label="Notes">
          <TextField value={d.notes} onChangeText={(t) => set({ notes: t })} multiline accessibilityLabel="Notes" />
        </FormField>
      </Card>

      {error ? <Text style={s.danger}>{error}</Text> : null}
      <Button label={busy ? 'Saving…' : existing ? 'Save' : 'Add lead'} onPress={save} disabled={busy} />
      {existing ? <Button label="Delete lead" variant="secondary" onPress={() => setConfirmDelete(true)} /> : null}
      <ConfirmDialog visible={confirmDelete} message={`Delete ${existing?.name ?? 'this lead'}?`} confirmLabel="Delete" onConfirm={remove} onCancel={() => setConfirmDelete(false)} />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: Spacing.two },
  flex: { flex: 1 },
  label: { color: C.text, fontSize: 14, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { minHeight: 38, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.pill, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, justifyContent: 'center' },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { color: C.text, fontSize: 13, fontWeight: '600' },
  chipTextOn: { color: C.onAccent },
});
