import { useCallback, useState } from 'react';
import { useFocusEffect, type Href } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Badge, Button, Card, EmptyState, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { addClient, loadClientList, searchClients, useClientList } from '@/data/clients';
import { formatShortDate } from '@/data/employee-roster';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';

// More › Clients (service businesses): everyone the business has done a job for.
// A client is saved automatically when a job is marked Completed (the same email
// or phone = the same client). Tap one for their details, jobs and reminders.
export default function ClientsScreen() {
  const list = useClientList();
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);

  useFocusEffect(
    useCallback(() => {
      loadClientList().catch(() => {});
    }, []),
  );

  const shown = list ? searchClients(list, query) : [];

  return (
    <OwnerScreen>
      <PageHeader onBack={() => goBack()} title="Clients" subtitle="Everyone you’ve done a job for. Clients are added when you mark a job as Completed." />

      <View style={styles.search}>
        <Icon name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} color={C.textSecondary} size={16} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search by name, email or phone"
          placeholderTextColor={C.textSecondary}
          style={styles.searchInput}
          accessibilityLabel="Search clients"
          autoCorrect={false}
          autoCapitalize="none"
        />
      </View>

      {adding ? <AddClient onDone={() => setAdding(false)} /> : <Button label="Add a client" variant="secondary" icon={{ ios: 'plus', android: 'add', web: 'add' }} onPress={() => setAdding(true)} />}

      {list === null ? (
        <ActivityIndicator color={C.accent} />
      ) : shown.length === 0 ? (
        <Card>
          <EmptyState
            icon={OwnerIcons.people}
            message={query ? 'No clients match that search.' : 'No clients yet. When you mark a job as Completed, its client is added here.'}
          />
        </Card>
      ) : (
        <Card title={`${shown.length} client${shown.length === 1 ? '' : 's'}`} icon={OwnerIcons.people}>
          <View>
            {shown.map((c, i) => (
              <Pressable
                key={c.id}
                onPress={() => router.push({ pathname: '/clients/[id]', params: { id: c.id } } as Href)}
                accessibilityRole="button"
                accessibilityLabel={`${c.name || 'Client'}, last job ${c.lastJobAt ? formatShortDate(new Date(c.lastJobAt)) : 'none'}`}
                style={({ pressed }) => [styles.row, i > 0 && styles.divider, pressed && styles.pressed]}>
                <View style={styles.flex}>
                  <View style={styles.nameRow}>
                    <Text style={styles.name} numberOfLines={1}>
                      {c.name || 'No name'}
                    </Text>
                    {c.unsubscribedAt ? <Badge label="Unsubscribed" tone="neutral" /> : null}
                  </View>
                  {c.email ? <Text style={styles.muted} numberOfLines={1}>{c.email}</Text> : null}
                  {c.phone ? <Text style={styles.muted}>{c.phone}</Text> : null}
                </View>
                <View style={styles.right}>
                  <Text style={styles.amount}>{c.lastJobAmount !== null ? formatMoney(c.lastJobAmount) : '—'}</Text>
                  <Text style={styles.muted}>{c.lastJobAt ? formatShortDate(new Date(c.lastJobAt)) : 'No jobs yet'}</Text>
                </View>
                <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={12} />
              </Pressable>
            ))}
          </View>
        </Card>
      )}
    </OwnerScreen>
  );
}

function AddClient({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!name.trim()) return setError('Type the client’s name.');
    setBusy(true);
    const r = await addClient({ name, email, phone, address, marketingConsent: consent });
    setBusy(false);
    if (r.error) return setError(r.error);
    onDone();
  }

  return (
    <Card title="New client" icon={OwnerIcons.people}>
      <FormField label="Name">
        <TextField value={name} onChangeText={setName} placeholder="e.g. Sam Smith" maxLength={200} />
      </FormField>
      <FormField label="Email">
        <TextField value={email} onChangeText={setEmail} placeholder="sam@example.com" keyboardType="email-address" autoCapitalize="none" maxLength={200} />
      </FormField>
      <FormField label="Phone">
        <TextField value={phone} onChangeText={setPhone} placeholder="0412 345 678" keyboardType="phone-pad" maxLength={30} />
      </FormField>
      <FormField label="Address">
        <TextField value={address} onChangeText={setAddress} placeholder="12 Example St, Suburb" maxLength={300} />
      </FormField>
      <SwitchRow
        label="Happy to receive reminders and offers"
        hint="Only turn this on if the client agreed. Without it, NexGain never sends them reminders or offers."
        value={consent}
        onChange={setConsent}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.buttons}>
        <View style={styles.flex}>
          <Button label="Cancel" variant="secondary" onPress={onDone} fill />
        </View>
        <View style={styles.flex}>
          <Button label={busy ? 'Saving…' : 'Save client'} onPress={save} disabled={busy} fill />
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
    minHeight: 48,
  },
  searchInput: { flex: 1, color: C.text, fontSize: 16, paddingVertical: Spacing.two },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three, minHeight: 64 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  pressed: { opacity: 0.6 },
  flex: { flex: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, flexWrap: 'wrap' },
  name: { color: C.text, fontSize: 16, fontWeight: '600' },
  muted: { color: C.textSecondary, fontSize: 14 },
  right: { alignItems: 'flex-end', gap: 2 },
  amount: { color: C.text, fontSize: 16, fontWeight: '600' },
  error: { color: C.danger, fontSize: 14 },
  buttons: { flexDirection: 'row', gap: Spacing.two },
});
