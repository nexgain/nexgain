import { useState } from 'react';
import { type Href } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Card, EmptyState, Icon, OwnerIcons, OwnerScreen, PageHeader, StatCard, StatGrid, TabRow } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusinessApps } from '@/data/business-apps';
import { useDocs } from '@/data/invoices';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { InvoiceRow } from '@/systems/hospitality/components/owner/invoice-ui';
import { saleWhen } from '@/systems/hospitality/components/owner/menu-ui';
import { hospitalityInvoices, hospitalityStatus, invoiceAmounts } from '@/systems/hospitality/data/invoice-status';
import { useHospitalityLoaded, type Sale } from '@/systems/hospitality/data/menu';
import { LeisureIcons, RangeSwitch, SplitBar, TypeRows } from '@/systems/leisure/components/owner/leisure-ui';
import { changeText, PAYMENT_LABEL, type RangeId } from '@/systems/leisure/data/sales';
import { useLeisureNumbers } from '@/systems/leisure/data/use-numbers';

const TABS = ['Sales', 'Party & group invoices', 'Unpaid', 'Overdue'] as const;
type Tab = (typeof TABS)[number];

const SOURCE_LABEL: Record<Sale['source'], string> = {
  sale: 'Sale',
  day: 'End of day',
  import: 'Imported',
  pos: 'Card machine / POS',
  stripe: 'Card payment',
  online: 'Online tickets',
};

// The Sales tab (NexGain Entertainment & Leisure): income for Today / Week /
// Month / Year with the change on the period before, guests, spend per guest,
// card vs cash, income by sales type, where sales come in, and every sale.
// Party, group and corporate packages can be sent as an invoice (the
// Invoices, Unpaid and Overdue tabs), marked paid, unpaid or overdue.
export default function LeisureSalesScreen() {
  const loaded = useHospitalityLoaded();
  const [tab, setTab] = useState<Tab>('Sales');
  const [rangeId, setRangeId] = useState<RangeId>('today');
  const [showAll, setShowAll] = useState(false);
  const n = useLeisureNumbers(rangeId);
  const invoices = hospitalityInvoices(useDocs());
  const shown = showAll ? n.sales : n.sales.slice(0, 20);
  const change = changeText(n.income, n.previousIncome);
  const paidKnown = n.payments.card + n.payments.cash + n.payments.other;

  return (
    <OwnerScreen>
      <PageHeader title="Sales" subtitle="Your income, where it came from, and who came in." />

      <View style={styles.actions}>
        <View style={styles.flex}>
          <Button fill label="+ Record sale" onPress={() => router.push('/leisure/record-sale' as Href)} />
        </View>
        <View style={styles.flex}>
          <Button fill label="End of day" icon={LeisureIcons.day} variant="secondary" onPress={() => router.push('/leisure/end-of-day' as Href)} />
        </View>
      </View>

      <TabRow tabs={TABS} active={tab} onChange={setTab} />

      {tab !== 'Sales' ? (
        <InvoiceList tab={tab} invoices={invoices} />
      ) : (
        <>
          <RangeSwitch value={rangeId} onChange={setRangeId} />

          <StatGrid columns={4}>
            <StatCard icon={OwnerIcons.money} label="Income" value={formatMoney(n.income)} change={change} changeLabel={`vs ${n.range.previousLabel}`} />
            <StatCard icon={LeisureIcons.guests} label="Guests" value={n.guests > 0 ? String(n.guests) : '—'} detail={n.guests > 0 ? n.range.label.toLowerCase() : 'Add guests when recording sales'} />
            <StatCard icon={OwnerIcons.trendingUp} label="Spend per guest" value={n.spendPerGuest === null ? '—' : formatMoney(n.spendPerGuest)} detail={n.range.label.toLowerCase()} />
            <StatCard
              icon={LeisureIcons.card}
              label="Card vs cash"
              value={paidKnown > 0 ? `${Math.round((n.payments.card / paidKnown) * 100)}% card` : '—'}
              detail={paidKnown > 0 ? `${formatMoney(n.payments.card)} card · ${formatMoney(n.payments.cash)} cash` : 'Choose card or cash when recording'}
            />
          </StatGrid>

          {!loaded ? (
            <ActivityIndicator color={C.accent} />
          ) : (
            <>
              <Card title="Income by sales type" icon={LeisureIcons.types}>
                {n.income === 0 ? (
                  <EmptyState
                    icon={LeisureIcons.sale}
                    message={`No sales ${rangeId === 'today' ? 'today' : `for ${n.range.label.toLowerCase()}`} yet. Tap + Record sale, or End of day to enter a whole day.`}
                  />
                ) : (
                  <>
                    <SplitBar rows={n.types} />
                    <TypeRows rows={n.types} />
                  </>
                )}
                <Pressable onPress={() => router.push('/leisure/sales-types' as Href)} accessibilityRole="button" hitSlop={8}>
                  <Text style={styles.link}>Rename, add or delete sales types</Text>
                </Pressable>
              </Card>

              <SalesSources sales={n.sales} />

              {n.sales.length > 0 && (
                <Card title={`${n.sales.length} sale${n.sales.length === 1 ? '' : 's'}`} icon={OwnerIcons.clock}>
                  <View>
                    {shown.map((s, i) => (
                      <Pressable
                        key={s.id}
                        onPress={() => router.push({ pathname: '/leisure/sale/[id]', params: { id: s.id } } as Href)}
                        accessibilityRole="button"
                        style={({ pressed }) => [styles.row, i > 0 && styles.divider, pressed && styles.pressed]}>
                        <View style={styles.flex}>
                          <Text style={styles.name} numberOfLines={1}>
                            {s.lines.map((l) => l.category || l.name).join(', ') || 'Sale'}
                          </Text>
                          <Text style={styles.muted}>
                            {[SOURCE_LABEL[s.source], saleWhen(s), s.guests ? `${s.guests} guests` : null, s.payment ? PAYMENT_LABEL[s.payment] : null].filter(Boolean).join(' · ')}
                          </Text>
                        </View>
                        <Text style={styles.amount}>{formatMoney(s.total)}</Text>
                        <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={12} />
                      </Pressable>
                    ))}
                  </View>
                  {n.sales.length > shown.length && (
                    <Pressable onPress={() => setShowAll(true)} accessibilityRole="button" hitSlop={8}>
                      <Text style={styles.link}>Show all {n.sales.length}</Text>
                    </Pressable>
                  )}
                </Card>
              )}
            </>
          )}
        </>
      )}
    </OwnerScreen>
  );
}

/**
 * Where sales come in: the card machine / POS, the game card system, the online
 * ticket website and cash. "Linked · auto" once sales arrive from it by
 * themselves; until then it says how to set it up (Australia first).
 */
function SalesSources({ sales }: { sales: Sale[] }) {
  const apps = useBusinessApps();
  const fromPos = sales.some((s) => s.source === 'pos' || s.source === 'stripe');
  const fromOnline = sales.some((s) => s.source === 'online');
  const wanted = (words: RegExp) => apps.some((a) => words.test(a.name.toLowerCase()));
  const sources = [
    {
      name: 'Card machine / POS',
      linked: fromPos,
      status: fromPos ? 'Linked · auto' : wanted(/square|tyro|lightspeed|zeller|pos|stripe|eftpos/) ? 'Added · linking coming soon' : 'Not linked yet',
    },
    { name: 'Game card system', linked: false, status: wanted(/game|card|embed|intercard|sacoa|semnox/) ? 'Added · linking coming soon' : 'Not linked yet' },
    { name: 'Online ticket website', linked: fromOnline, status: fromOnline ? 'Linked · auto' : wanted(/ticket|eventbrite|humanitix|roller|booking/) ? 'Added · linking coming soon' : 'Not linked yet' },
    { name: 'Cash', linked: true, status: 'Entered at end of day' },
  ];
  return (
    <Card title="Where sales come in" icon={LeisureIcons.card}>
      {sources.map((s, i) => (
        <View key={s.name} style={[styles.row, i > 0 && styles.divider]}>
          <Text style={[styles.name, styles.flex]}>{s.name}</Text>
          <View style={[styles.pill, s.linked ? styles.pillOn : styles.pillOff]}>
            <Text style={[styles.pillText, s.linked && styles.pillTextOn]}>{s.status}</Text>
          </View>
        </View>
      ))}
      <Text style={styles.muted}>
        Until a system is linked, record its sales with + Record sale or End of day. Tell us which systems you use in More › Integrations so we can link them first.
      </Text>
      <Pressable onPress={() => router.navigate('/integrations')} accessibilityRole="button" hitSlop={8}>
        <Text style={styles.link}>Open Integrations</Text>
      </Pressable>
    </Card>
  );
}

/** Party, group and corporate invoices: all, Unpaid or Overdue, with what's owing. */
function InvoiceList({ tab, invoices }: { tab: Exclude<Tab, 'Sales'>; invoices: ReturnType<typeof hospitalityInvoices> }) {
  const shown = invoices.filter((d) => tab === 'Party & group invoices' || hospitalityStatus(d) === (tab === 'Unpaid' ? 'Unpaid' : 'Overdue'));
  const owing = shown.reduce((sum, d) => sum + invoiceAmounts(d).owing, 0);
  return (
    <>
      {tab !== 'Party & group invoices' && (
        <View style={styles.owingBox}>
          <Text style={styles.owingLabel}>{tab === 'Unpaid' ? 'Total unpaid' : 'Total overdue'}</Text>
          <Text style={[styles.owingValue, tab === 'Overdue' && owing > 0 && { color: C.danger }]}>{formatMoney(owing)}</Text>
        </View>
      )}
      <Button label="New party / group invoice" icon={LeisureIcons.plus} variant="secondary" onPress={() => router.push({ pathname: '/leisure/record-sale', params: { mode: 'invoice' } } as Href)} />
      <Card>
        {shown.length === 0 ? (
          <EmptyState
            icon={OwnerIcons.receipt}
            message={
              tab === 'Party & group invoices'
                ? 'No invoices yet. For parties, groups and corporate packages, tap New party / group invoice (or Record sale › Send as invoice).'
                : tab === 'Unpaid'
                  ? 'No unpaid invoices.'
                  : 'No overdue invoices. Nice!'
            }
          />
        ) : (
          <View>
            {shown.map((d, i) => (
              <InvoiceRow key={d.id} doc={d} showDivider={i > 0} onPress={() => router.push({ pathname: '/leisure/invoice/[id]', params: { id: d.id } } as Href)} />
            ))}
          </View>
        )}
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  owingBox: { gap: 4, padding: Spacing.three, borderRadius: 12, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border },
  owingLabel: { color: C.textSecondary, fontSize: 13, fontWeight: '600' },
  owingValue: { color: C.text, fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  flex: { flex: 1, gap: 2 },
  pressed: { opacity: 0.7 },
  actions: { flexDirection: 'row', gap: Spacing.three - 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, paddingVertical: Spacing.two, minHeight: 48 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  name: { color: C.text, fontSize: 15, fontWeight: '600' },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  amount: { color: C.text, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: Radius.medium },
  pillOn: { backgroundColor: C.successSoft },
  pillOff: { backgroundColor: C.background },
  pillText: { color: C.textSecondary, fontSize: 12, fontWeight: '700' },
  pillTextOn: { color: C.success },
});
