// NexGain Real Estate agencies: Rentals (the rent roll).
//   RentalsScreen     every managed property: tenant, weekly rent, lease end and
//                     paid / in arrears / vacant; "+ Add rental"; "Rent received"
//                     moves "paid to" on a week. (/realestate/rentals?filter=arrears)
//   RentalEditScreen  add or edit one (/realestate/rental/new or /<id>).
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { SelectBox } from '@/components/owner/employee-ui';
import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Badge, Button, Card, EmptyState, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';

import { OptionalDate } from '../components/optional-date';
import { Pills, ReIcons, reStyles as s } from '../components/re-ui';
import { dayKey, fromDayKey, leasesEnding, rentStatus } from '../data/numbers';
import { deleteRental, saveRental, useRealEstate, type Rental, type RentalDraft } from '../data/realestate';

type Filter = 'all' | 'arrears' | 'vacant' | 'ending';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'arrears', label: 'In arrears' },
  { id: 'ending', label: 'Leases ending' },
  { id: 'vacant', label: 'Vacant' },
];

const niceDay = (k: string | null) => (k ? fromDayKey(k).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const addDaysKey = (k: string, days: number) => {
  const d = fromDayKey(k);
  d.setDate(d.getDate() + days);
  return dayKey(d);
};

export function RentalsScreen() {
  const params = useLocalSearchParams<{ filter?: string }>();
  const re = useRealEstate();
  const today = dayKey(new Date());
  const [filter, setFilter] = useState<Filter>(FILTERS.some((f) => f.id === params.filter) ? (params.filter as Filter) : 'all');
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ending = new Set(leasesEnding(re.rentals, today).map((r) => r.id));
  const text = q.trim().toLowerCase();
  const list = re.rentals.filter((r) => {
    const st = rentStatus(r, today).state;
    if (filter === 'arrears' && st !== 'arrears') return false;
    if (filter === 'vacant' && st !== 'vacant') return false;
    if (filter === 'ending' && !ending.has(r.id)) return false;
    return !text || [r.address, r.suburb, r.tenantName, r.landlordName].some((x) => x.toLowerCase().includes(text));
  });
  const let_ = re.rentals.filter((r) => !r.vacant);
  const weekly = Math.round(let_.reduce((t, r) => t + r.weeklyRent, 0) * 100) / 100;
  const arrears = re.rentals.filter((r) => rentStatus(r, today).state === 'arrears');
  const owing = Math.round(arrears.reduce((t, r) => t + rentStatus(r, today).owing, 0) * 100) / 100;

  async function rentReceived(r: Rental) {
    setError(null);
    const e = await saveRental({ ...r, paidTo: addDaysKey(r.paidTo ?? today, 7) });
    if (e) setError(e);
  }

  return (
    <OwnerScreen>
      <PageHeader
        title="Rentals"
        subtitle="Your rent roll"
        onBack={() => goBack('/realestate/dashboard' as never)}
        right={
          <Pressable onPress={() => router.push({ pathname: '/realestate/rental/[id]', params: { id: 'new' } } as never)} accessibilityRole="button" style={({ pressed }) => [s.addButton, pressed && s.pressed]}>
            <Text style={s.addText}>+ Add rental</Text>
          </Pressable>
        }
      />
      <View style={s.card}>
        <View style={s.row}>
          <Text style={[s.body, s.flex]}>Rent roll</Text>
          <Text style={s.title}>
            {let_.length} home{let_.length === 1 ? '' : 's'} · {formatMoney(weekly, { cents: false })}/wk
          </Text>
        </View>
        <View style={s.row}>
          <Text style={[s.body, s.flex]}>In arrears</Text>
          <Text style={[s.title, arrears.length > 0 && s.danger]}>
            {arrears.length} · {formatMoney(owing, { cents: false })} owing
          </Text>
        </View>
      </View>
      <View style={s.search}>
        <Icon name={ReIcons.search} color={C.textSecondary} size={16} />
        <TextInput value={q} onChangeText={setQ} placeholder="Search address, tenant or landlord" placeholderTextColor={C.textSecondary} style={s.searchInput} accessibilityLabel="Search rentals" />
      </View>
      <Pills options={FILTERS} value={filter} onChange={setFilter} />
      {error ? <Text style={s.danger}>{error}</Text> : null}
      {list.length === 0 ? (
        <EmptyState icon={ReIcons.key} message={re.rentals.length === 0 ? 'No rentals yet. Tap “+ Add rental” to build your rent roll.' : 'Nothing matches.'} />
      ) : (
        list.map((r) => {
          const st = rentStatus(r, today);
          return (
            <Pressable key={r.id} onPress={() => router.push({ pathname: '/realestate/rental/[id]', params: { id: r.id } } as never)} accessibilityRole="button" style={({ pressed }) => [s.card, pressed && s.pressed]}>
              <View style={s.row}>
                <View style={s.flex}>
                  <Text style={s.title}>{r.address}</Text>
                  <Text style={s.small}>{[r.suburb, r.vacant ? 'Vacant' : r.tenantName || 'Tenant not entered'].filter(Boolean).join(' · ')}</Text>
                </View>
                {st.state === 'vacant' ? (
                  <Badge label="Vacant" tone="neutral" />
                ) : st.state === 'arrears' ? (
                  <Badge label={`${st.daysBehind} day${st.daysBehind === 1 ? '' : 's'} behind`} tone="danger" />
                ) : (
                  <Badge label="Paid" tone="success" />
                )}
              </View>
              <View style={s.row}>
                <Text style={[s.small, s.flex]}>
                  {formatMoney(r.weeklyRent, { cents: false })}/wk · lease ends {niceDay(r.leaseEnd)}
                  {ending.has(r.id) ? ' (soon)' : ''}
                </Text>
                {st.state === 'arrears' ? <Text style={[s.small, s.danger]}>{formatMoney(st.owing, { cents: false })} owing</Text> : null}
              </View>
              {!r.vacant ? (
                <View style={s.row}>
                  <Text style={[s.small, s.flex]}>Paid to {niceDay(r.paidTo)}</Text>
                  <Pressable onPress={() => rentReceived(r)} accessibilityRole="button" accessibilityLabel={`Rent received for ${r.address}`} hitSlop={6} style={({ pressed }) => [styles.received, pressed && s.pressed]}>
                    <Text style={styles.receivedText}>+ Week paid</Text>
                  </Pressable>
                </View>
              ) : null}
            </Pressable>
          );
        })
      )}
    </OwnerScreen>
  );
}

export function RentalEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const re = useRealEstate();
  const existing = re.rentals.find((r) => r.id === id) ?? null;
  if (id !== 'new' && !existing) {
    return (
      <OwnerScreen>
        <PageHeader title="Rental" onBack={() => goBack('/realestate/rentals' as never)} />
        <Text style={s.muted}>{re.loaded ? 'This rental wasn’t found.' : 'Loading…'}</Text>
      </OwnerScreen>
    );
  }
  return <RentalForm key={existing?.id ?? 'new'} existing={existing} />;
}

function RentalForm({ existing }: { existing: Rental | null }) {
  const re = useRealEstate();
  const [d, setD] = useState<RentalDraft>(
    existing
      ? { ...existing }
      : { id: null, agentId: null, address: '', suburb: '', landlordName: '', tenantName: '', tenantPhone: '', tenantEmail: '', weeklyRent: 0, leaseStart: null, leaseEnd: null, paidTo: dayKey(new Date()), vacant: false, notes: '' },
  );
  const [rent, setRent] = useState(d.weeklyRent ? String(d.weeklyRent) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (changes: Partial<RentalDraft>) => setD((x) => ({ ...x, ...changes }));

  async function save() {
    setError(null);
    if (!d.address.trim()) return setError('Enter the address.');
    const r = Number(rent.replace(/[$,\s]/g, ''));
    if (!rent.trim() || !Number.isFinite(r) || r < 0) return setError('Enter the weekly rent.');
    if (d.leaseStart && d.leaseEnd && d.leaseEnd < d.leaseStart) return setError('The lease ends before it starts.');
    setBusy(true);
    const e = await saveRental({ ...d, weeklyRent: Math.round(r * 100) / 100 });
    setBusy(false);
    if (e) return setError(e);
    goBack('/realestate/rentals' as never);
  }

  async function remove() {
    if (!existing) return;
    setConfirmDelete(false);
    const e = await deleteRental(existing.id);
    if (e) return setError(e);
    goBack('/realestate/rentals' as never);
  }

  return (
    <OwnerScreen>
      <PageHeader title={existing ? existing.address : 'Add rental'} onBack={() => goBack('/realestate/rentals' as never)} />
      <Card title="Property" icon={OwnerIcons.calendar}>
        <FormField label="Address">
          <TextField value={d.address} onChangeText={(t) => set({ address: t })} placeholder="e.g. 4/18 Hill St" accessibilityLabel="Address" />
        </FormField>
        <FormField label="Suburb">
          <TextField value={d.suburb} onChangeText={(t) => set({ suburb: t })} accessibilityLabel="Suburb" />
        </FormField>
        <FormField label="Landlord">
          <TextField value={d.landlordName} onChangeText={(t) => set({ landlordName: t })} accessibilityLabel="Landlord" />
        </FormField>
        {re.agents.some((a) => a.active) ? (
          <FormField label="Property manager">
            <SelectBox
              label="Property manager"
              value={d.agentId ?? ''}
              options={['', ...re.agents.filter((a) => a.active).map((a) => a.id)]}
              display={(v) => (v ? (re.agents.find((a) => a.id === v)?.name ?? v) : 'Me')}
              onChange={(v) => set({ agentId: v || null })}
            />
          </FormField>
        ) : null}
        <FormField label="Weekly rent ($)">
          <TextField value={rent} onChangeText={setRent} keyboardType="decimal-pad" placeholder="e.g. 650" accessibilityLabel="Weekly rent" />
        </FormField>
        <SwitchRow label="Vacant" value={d.vacant} onChange={(vacant) => set({ vacant })} />
      </Card>

      {!d.vacant ? (
        <Card title="Tenant and lease" icon={OwnerIcons.people}>
          <FormField label="Tenant">
            <TextField value={d.tenantName} onChangeText={(t) => set({ tenantName: t })} accessibilityLabel="Tenant" />
          </FormField>
          <View style={styles.pair}>
            <FormField label="Phone" style={s.flex}>
              <TextField value={d.tenantPhone} onChangeText={(t) => set({ tenantPhone: t })} keyboardType="phone-pad" accessibilityLabel="Tenant phone" />
            </FormField>
            <FormField label="Email" style={s.flex}>
              <TextField value={d.tenantEmail} onChangeText={(t) => set({ tenantEmail: t })} keyboardType="email-address" autoCapitalize="none" accessibilityLabel="Tenant email" />
            </FormField>
          </View>
          <FormField label="Lease start">
            <OptionalDate label="Lease start" value={d.leaseStart} onChange={(leaseStart) => set({ leaseStart })} />
          </FormField>
          <FormField label="Lease end">
            <OptionalDate label="Lease end" value={d.leaseEnd} onChange={(leaseEnd) => set({ leaseEnd })} />
          </FormField>
          <FormField label="Rent paid up to">
            <OptionalDate label="Paid to" value={d.paidTo} onChange={(paidTo) => set({ paidTo })} />
          </FormField>
          <Text style={s.muted}>If “paid to” is before today, the rental shows as in arrears, with how much is owing.</Text>
        </Card>
      ) : null}

      <Card title="Notes" icon={OwnerIcons.info}>
        <TextField value={d.notes} onChangeText={(t) => set({ notes: t })} multiline accessibilityLabel="Notes" />
      </Card>

      {error ? <Text style={s.danger}>{error}</Text> : null}
      <Button label={busy ? 'Saving…' : existing ? 'Save' : 'Add rental'} onPress={save} disabled={busy} />
      {existing ? <Button label="Delete rental" variant="secondary" onPress={() => setConfirmDelete(true)} /> : null}
      <ConfirmDialog visible={confirmDelete} message={`Delete ${existing?.address ?? 'this rental'}?`} confirmLabel="Delete" onConfirm={remove} onCancel={() => setConfirmDelete(false)} />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: Spacing.two },
  received: { minHeight: 32, paddingHorizontal: Spacing.two + 2, borderRadius: 16, borderWidth: 1, borderColor: C.border, justifyContent: 'center' },
  receivedText: { color: C.accent, fontSize: 13, fontWeight: '700' },
});
