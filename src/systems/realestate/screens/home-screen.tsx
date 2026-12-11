// NexGain Real Estate: Home.
//   Solo:   "Fees earned this month" (they keep 100%), tiles (active listings,
//           under offer, leads to call), "My day" (their schedule) and AI insights.
//   Agency: "Agency commission this month" (the agency's share), sales settling
//           and under offer; tiles (active listings, rent roll, rent in arrears,
//           open homes today); AI insights; quick actions.
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { GstTile } from '@/components/owner/gst-tile';
import { OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { formatDay, gstTotals, quarterOf, useGstQuarter } from '@/data/gst';
import { formatMoney } from '@/data/payroll';
import { businessUsesGst } from '@/data/super-rules';
import { router } from '@/lib/nav';
import { StpBanner } from '@/modules/stp';

import { AttentionCard } from '../components/attention-card';
import { Hero, QuickAction, ReIcons, reStyles as s, ScheduleRow, Tile, Tiles } from '../components/re-ui';
import { useRealEstateInsightsRefresh } from '../data/insights-refresh';
import { agencyShareIn, dayKey, eventsOn, feesIn, homeInsights, isActive, leadsToCall, monthRange, rentStatus } from '../data/numbers';
import { soldDay } from '../data/agent-stats';
import { EVENT_KIND_LABEL, needsAgent, useRealEstate } from '../data/realestate';
import { InboxButton } from '@/components/messages/parts';

const greeting = (d: Date) => (d.getHours() < 12 ? 'Good morning' : d.getHours() < 17 ? 'Good afternoon' : 'Good evening');
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });

export function RealEstateHomeScreen() {
  const business = useBusiness();
  const re = useRealEstate();
  const now = new Date();
  const today = dayKey(now);
  const month = monthRange(now);
  const agency = re.settings.mode === 'agency';
  const quarter = quarterOf(now);
  const gst = useGstQuarter(quarter);
  const gstToSetAside = businessUsesGst(business) && gst.status === 'ready' ? gstTotals(gst.items).toPay : null;
  const firstName = (business?.ownerName ?? '').split(' ')[0];
  // The AI's "Needs attention" stays up to date as listings, leads and commission change.
  useRealEstateInsightsRefresh();
  /** Each tile opens just its own listings (e.g. Sold this month: only what sold this month). */
  const openList = (show: string) => () => router.push({ pathname: '/realestate/listing-list', params: { show } } as never);

  if (!re.loaded) {
    return (
      <OwnerScreen>
        <ActivityIndicator color={C.accent} />
      </OwnerScreen>
    );
  }

  const settling = re.listings.filter((l) => l.stage === 'settling').length;
  const underOffer = re.listings.filter((l) => l.stage === 'under_offer').length;
  const active = re.listings.filter(isActive).length;
  const toCall = leadsToCall(re.leads, today);
  const day = eventsOn(re.events, today);
  const insights = homeInsights({
    listings: re.listings,
    leads: re.leads,
    rentals: agency ? re.rentals : [],
    today,
    gstToSetAside,
    quarterEnd: formatDay(new Date(quarter.end.getTime() - 86_400_000)),
  });

  const header = (
    <PageHeader
      title={firstName ? `${greeting(now)}, ${firstName}` : greeting(now)}
      subtitle={business?.businessName || now.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })}
      right={<InboxButton />}
    />
  );
  const notReady = re.notReady ? <Text style={s.warn}>Real estate isn’t switched on yet: the database update hasn’t been run.</Text> : null;

  if (!agency) {
    const fees = feesIn(re.listings, month.start, month.end);
    return (
      <OwnerScreen>
        {header}
        {notReady}
        <Hero label="Fees earned this month" value={formatMoney(fees.total, { cents: false })} sub={`All yours · ${settling} sale${settling === 1 ? '' : 's'} settling`} />
        <Tiles columns={3}>
          <Tile label="Active listings" value={String(active)} onPress={openList('active')} />
          <Tile label="Under offer" value={String(underOffer)} onPress={openList('under_offer')} />
          <Tile label="Leads to call" value={String(toCall.length)} warn={toCall.length > 0} onPress={() => router.navigate('/realestate/leads' as never)} />
        </Tiles>
        <View style={[s.row, styles.sectionRow]}>
          <Text style={[s.section, s.flex]}>My day</Text>
          <Pressable onPress={() => router.push({ pathname: '/realestate/event/[id]', params: { id: 'new' } } as never)} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.link}>+ Add</Text>
          </Pressable>
        </View>
        <View style={s.listCard}>
          {day.length === 0 ? (
            <Text style={[s.muted, styles.empty]}>Nothing booked today. Add open homes, appraisals and calls to see them here.</Text>
          ) : (
            day.map((e, i) => (
              <ScheduleRow
                key={e.id}
                first={i === 0}
                time={timeOf(e.startsAt)}
                title={e.title || EVENT_KIND_LABEL[e.kind]}
                detail={[EVENT_KIND_LABEL[e.kind], re.listings.find((l) => l.id === e.listingId)?.address].filter(Boolean).join(' · ')}
                onPress={() => router.push({ pathname: '/realestate/event/[id]', params: { id: e.id } } as never)}
              />
            ))
          )}
        </View>
        <AttentionCard fallback={insights} />
        <GstTile />
      </OwnerScreen>
    );
  }

  // Agency
  const share = agencyShareIn(re.listings, re.commissions, month.start, month.end);
  const rentRoll = re.rentals.filter((r) => !r.vacant).length;
  const arrears = re.rentals.filter((r) => rentStatus(r, today).state === 'arrears').length;
  // Company totals (no schedule here: each agent has their own; see their profile on Agents).
  const soldMonth = re.listings.filter((l) => l.stage === 'settled' && (soldDay(l) ?? '') >= month.start && (soldDay(l) ?? '') < month.end).length;
  const forLease = re.listings.filter((l) => l.stage === 'for_lease').length;
  const leased = re.listings.filter((l) => l.stage === 'leased').length;
  const payable = re.commissions.filter((c) => c.status === 'ready');
  const toApprove = re.listings.filter((l) => l.approvalStatus === 'pending').length;
  const orphans = needsAgent(re.listings, re.agents).length;
  return (
    <OwnerScreen>
      {header}
      {notReady}
      {/* Single Touch Payroll reminders (Australia only). */}
      <StpBanner />
      <Hero
        label="Agency commission this month"
        value={formatMoney(share.total, { cents: false })}
        sub={`${settling} sale${settling === 1 ? '' : 's'} settling · ${underOffer} under offer`}
      />
      <Tiles columns={2}>
        <Tile label="Active listings" value={String(active)} onPress={openList('active')} />
        <Tile label="Rent roll" value={`${rentRoll} home${rentRoll === 1 ? '' : 's'}`} onPress={() => router.push({ pathname: '/realestate/rentals', params: { filter: 'all' } } as never)} />
        <Tile label="Rent in arrears" value={String(arrears)} warn={arrears > 0} onPress={() => router.push({ pathname: '/realestate/rentals', params: { filter: 'arrears' } } as never)} />
        <Tile label="Sold this month" value={String(soldMonth)} onPress={openList('sold_month')} />
        <Tile label="For lease" value={String(forLease)} onPress={openList('for_lease')} />
        <Tile label="Leased" value={String(leased)} onPress={openList('leased')} />
      </Tiles>
      {toApprove > 0 || orphans > 0 ? (
        <Pressable onPress={() => router.navigate('/realestate/listings' as never)} accessibilityRole="button" style={({ pressed }) => [s.card, pressed && s.pressed]}>
          <Text style={s.title}>
            {[toApprove > 0 ? `${toApprove} listing${toApprove === 1 ? '' : 's'} to approve` : null, orphans > 0 ? `${orphans} need${orphans === 1 ? 's' : ''} an agent` : null].filter(Boolean).join(' · ')}
          </Text>
          <Text style={s.muted}>Open Listings to approve agents’ new listings and reassign listings without an agent.</Text>
        </Pressable>
      ) : null}
      {payable.length > 0 ? (
        <Pressable onPress={() => router.navigate('/realestate/payroll-super' as never)} accessibilityRole="button" style={({ pressed }) => [s.card, pressed && s.pressed]}>
          <Text style={s.title}>
            {payable.length} commission{payable.length === 1 ? '' : 's'} payable ({formatMoney(payable.reduce((t, c) => t + c.agentAmount, 0), { cents: false })})
          </Text>
          <Text style={s.muted}>Settled sales: approve them for this pay run on the Payroll page.</Text>
        </Pressable>
      ) : null}
      <AttentionCard fallback={insights} />
      <View style={styles.quick}>
        <QuickAction icon={ReIcons.plus} label="New listing" onPress={() => router.push({ pathname: '/realestate/listing/[id]', params: { id: 'new' } } as never)} />
        <QuickAction icon={ReIcons.person} label="Agents" onPress={() => router.navigate('/realestate/agents' as never)} />
        <QuickAction icon={ReIcons.key} label="Rentals" onPress={() => router.navigate('/realestate/rentals' as never)} />
        <QuickAction icon={ReIcons.money} label="Payroll" onPress={() => router.navigate('/realestate/payroll-super' as never)} />
      </View>
      {toCall.length > 0 && (
        <Pressable onPress={() => router.navigate('/realestate/leads' as never)} accessibilityRole="button" style={({ pressed }) => [s.card, pressed && s.pressed]}>
          <Text style={s.title}>{toCall.length} lead{toCall.length === 1 ? '' : 's'} to call</Text>
          <Text style={s.muted}>{toCall.slice(0, 3).map((l) => l.name).join(', ')}{toCall.length > 3 ? '…' : ''}</Text>
        </Pressable>
      )}
      <GstTile />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  sectionRow: { marginTop: Spacing.one },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  empty: { paddingVertical: Spacing.three },
  quick: { flexDirection: 'row', gap: Spacing.two },
});
