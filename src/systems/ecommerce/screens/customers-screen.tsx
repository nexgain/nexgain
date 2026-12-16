// NexGain E-commerce: Customers (More › Customers). Everyone who has ordered,
// on every channel, merged by email / phone: total spent, orders, average
// order, first / last order, channels, marketing consent, tags. Groups: VIP,
// repeat, one-time, at risk (no order in 90 days), new. 30 at a time.
// A customer's page: orders, lifetime value, loyalty points, store credit,
// tags, notes, birthday and marketing consent (Spam Act: only with their OK).
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Badge, Button, Card, EmptyState, goBack, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';

import { EcIcons, ecStyles as s, Pills, Tile, Tiles } from '../components/ec-ui';
import { Chips, InfoRow } from '../components/ec-form';
import { channelName } from '../constants/ecommerce-types';
import { GROUP_LABEL, lifetimeValue, loadCustomer, loadCustomers, updateCustomer, type Customer, type CustomerDetail, type CustomerGroup } from '../data/customers';

const GROUPS: { id: CustomerGroup | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'vip', label: 'VIP' },
  { id: 'repeat', label: 'Repeat' },
  { id: 'new', label: 'New' },
  { id: 'one_time', label: 'One-time' },
  { id: 'at_risk', label: 'At risk' },
];
const TONE: Record<CustomerGroup, 'success' | 'info' | 'warning' | 'neutral' | 'danger'> = { vip: 'success', repeat: 'info', new: 'info', one_time: 'neutral', at_risk: 'warning', none: 'neutral' };
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : '–');

export function EcommerceCustomersScreen() {
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState<CustomerGroup | 'all'>('all');
  const [sort, setSort] = useState<'recent' | 'spent' | 'orders' | 'name'>('recent');
  const [list, setList] = useState<Customer[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    (p: number) => {
      loadCustomers(search, group, sort, p).then((r) => {
        setList((old) => (p === 0 ? r.list : [...(old ?? []), ...r.list]));
        setTotal(r.total);
        setError(r.error);
      });
    },
    [search, group, sort],
  );
  useFocusEffect(
    useCallback(() => {
      setPage(0);
      const t = setTimeout(() => load(0), 250);
      return () => clearTimeout(t);
    }, [load]),
  );

  return (
    <OwnerScreen>
      <PageHeader title="Customers" subtitle="Everyone who has bought from you, on every channel." onBack={() => goBack('/ecommerce/menu' as never)} />
      <View style={s.search}>
        <Icon name={EcIcons.search} color={C.textSecondary} size={16} />
        <TextInput value={search} onChangeText={setSearch} placeholder="Name, email, phone or tag" placeholderTextColor={C.textSecondary} autoCorrect={false} accessibilityLabel="Search customers" style={s.searchInput} />
      </View>
      <Pills options={GROUPS} value={group} onChange={setGroup} />
      <Chips
        options={[
          { id: 'recent', label: 'Recent' },
          { id: 'spent', label: 'Top spenders' },
          { id: 'orders', label: 'Most orders' },
          { id: 'name', label: 'A–Z' },
        ]}
        value={sort}
        onChange={setSort}
      />
      {error ? <Text style={s.danger}>{error}</Text> : null}
      {list === null ? (
        <ActivityIndicator color={C.accent} />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState icon={EcIcons.chat} message={search ? 'No customers match.' : 'No customers yet. They appear here as orders come in.'} />
        </Card>
      ) : (
        <>
          <Text style={s.small}>{total} customer{total === 1 ? '' : 's'}</Text>
          <View style={s.listCard}>
            {list.map((c, i) => (
              <Pressable key={c.id} onPress={() => router.push({ pathname: '/ecommerce/customer/[id]', params: { id: c.id } } as never)} accessibilityRole="button" style={({ pressed }) => [styles.row, i > 0 && s.divider, pressed && s.pressed]}>
                <View style={s.flex}>
                  <View style={s.row}>
                    <Text style={[s.title, s.flex]} numberOfLines={1}>
                      {c.name || c.email || c.phone || 'Customer'}
                    </Text>
                    <Text style={s.title}>{formatMoney(c.totalSpent, { cents: false })}</Text>
                  </View>
                  <Text style={s.small} numberOfLines={1}>
                    {c.ordersCount} order{c.ordersCount === 1 ? '' : 's'} · avg {formatMoney(c.averageOrder)} · last {day(c.lastOrderAt)}
                    {c.channels.length ? ` · ${c.channels.map(channelName).join(', ')}` : ''}
                  </Text>
                  <View style={[s.row, styles.tags]}>
                    <Badge label={GROUP_LABEL[c.group]} tone={TONE[c.group]} />
                    {c.marketing ? <Badge label="Email OK" tone="success" /> : c.unsubscribed ? <Badge label="Unsubscribed" tone="neutral" /> : null}
                    {c.tags.slice(0, 3).map((t) => (
                      <Badge key={t} label={t} tone="neutral" />
                    ))}
                  </View>
                </View>
              </Pressable>
            ))}
          </View>
          {list.length < total ? (
            <Pressable
              onPress={() => {
                setPage(page + 1);
                load(page + 1);
              }}
              accessibilityRole="button"
              style={({ pressed }) => [s.more, pressed && s.pressed]}>
              <Text style={s.moreText}>Load more</Text>
            </Pressable>
          ) : null}
        </>
      )}
    </OwnerScreen>
  );
}

export function EcommerceCustomerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [c, setC] = useState<CustomerDetail | null | undefined>(undefined);
  const [tags, setTags] = useState('');
  const [notes, setNotes] = useState('');
  const [birthday, setBirthday] = useState('');
  const [marketing, setMarketing] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!id) return;
      loadCustomer(id).then((d) => {
        setC(d);
        if (d) {
          setTags(d.tags.join(', '));
          setNotes(d.notes);
          setBirthday(d.birthday ?? '');
          setMarketing(d.marketing);
        }
      });
    }, [id]),
  );

  if (c === undefined) {
    return (
      <OwnerScreen>
        <PageHeader title="Customer" onBack={() => goBack('/ecommerce/customers' as never)} />
        <ActivityIndicator color={C.accent} />
      </OwnerScreen>
    );
  }
  if (!c) {
    return (
      <OwnerScreen>
        <PageHeader title="Customer" onBack={() => goBack('/ecommerce/customers' as never)} />
        <Text style={s.muted}>This customer couldn’t be found.</Text>
      </OwnerScreen>
    );
  }
  const ltv = lifetimeValue(c);

  async function save() {
    const e = await updateCustomer(c!.id, { tags: tags.split(',').map((t) => t.trim()).filter(Boolean), notes, birthday: birthday.trim() || null, marketing });
    setMessage(e ? { text: e, error: true } : { text: 'Saved.' });
  }

  return (
    <OwnerScreen>
      <PageHeader title={c.name || c.email || 'Customer'} subtitle={[c.email, c.phone].filter(Boolean).join(' · ')} onBack={() => goBack('/ecommerce/customers' as never)} />
      <Tiles columns={2}>
        <Tile label="Total spent" value={formatMoney(c.totalSpent, { cents: false })} />
        <Tile label="Orders" value={String(c.ordersCount)} />
        <Tile label="Lifetime value per year" value={formatMoney(ltv.perYear, { cents: false })} />
        <Tile label="Average order" value={c.ordersCount ? formatMoney(c.totalSpent / c.ordersCount) : '–'} />
      </Tiles>
      <Card>
        <InfoRow label="First order" value={day(c.firstOrderAt)} />
        <InfoRow label="Last order" value={day(c.lastOrderAt)} />
        <InfoRow label="Channels" value={c.channels.map(channelName).join(', ') || '–'} />
        {c.points ? <InfoRow label="Loyalty points" value={String(c.points)} /> : null}
        {c.storeCredit ? <InfoRow label="Store credit" value={formatMoney(c.storeCredit)} /> : null}
        {c.address ? <Text style={s.small}>{c.address}</Text> : null}
      </Card>
      <Card title="Orders">
        {c.orders.map((o, i) => (
          <Pressable key={o.id} onPress={() => router.push({ pathname: '/ecommerce/order/[id]', params: { id: o.id } } as never)} accessibilityRole="button" style={[styles.order, i > 0 && s.divider]}>
            <Text style={[s.body, s.flex]}>
              {o.number} · {day(o.placedAt)}
            </Text>
            <Text style={s.small}>{o.status.replace('_', ' ')}</Text>
            <Text style={s.title}>{formatMoney(o.total)}</Text>
          </Pressable>
        ))}
        {c.orders.length === 0 ? <Text style={s.muted}>No orders.</Text> : null}
      </Card>
      <Card title="Details">
        <FormField label="Tags (comma between)">
          <TextField value={tags} onChangeText={setTags} placeholder="e.g. wholesale, influencer, Sydney" accessibilityLabel="Tags" />
        </FormField>
        <FormField label="Birthday (YYYY-MM-DD, for the birthday email)">
          <TextField value={birthday} onChangeText={setBirthday} placeholder="1990-04-21" accessibilityLabel="Birthday" />
        </FormField>
        <FormField label="Notes">
          <TextField value={notes} onChangeText={setNotes} multiline maxLength={5000} accessibilityLabel="Notes" />
        </FormField>
        {c.unsubscribed ? (
          <Text style={s.small}>Unsubscribed: they’ll never be sent marketing again.</Text>
        ) : (
          <SwitchRow
            label="Agreed to marketing emails"
            hint="Only tick this if they said yes (e.g. ticked the box at checkout). Australian Spam Act."
            value={marketing}
            onChange={setMarketing}
          />
        )}
        {message ? <Text style={message.error ? s.danger : styles.ok}>{message.text}</Text> : null}
        <Button label="Save" onPress={save} />
      </Card>
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  row: { paddingVertical: Spacing.three - 4, minHeight: 64 },
  tags: { marginTop: 4, flexWrap: 'wrap' },
  order: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two + 2 },
  ok: { color: C.success, fontSize: 14, fontWeight: '600' },
});
