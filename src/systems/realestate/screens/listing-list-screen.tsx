// NexGain Real Estate (owner): the listings behind a Home tile, and only those.
//   /realestate/listing-list?show=active        For sale, under offer, under contract
//                                  under_offer   Under offer
//                                  contract      Under contract
//                                  sold_month    Sold this month (by the date it sold)
//                                  sold_year     Sold this financial year
//                                  for_lease     For lease
//                                  leased        Leased
//                                  appraisal     Appraisals
// Each list has its own total (sale prices and fees for sold, weekly rent for leases).
import { useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';

import { EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { useBusiness } from '@/data/business';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';

import { ListingCard, ReIcons, reStyles as s } from '../components/re-ui';
import { soldDay } from '../data/agent-stats';
import { financialYearRange, isActive, monthRange } from '../data/numbers';
import { useRealEstate, type Listing } from '../data/realestate';

export type ListingListKind = 'active' | 'under_offer' | 'contract' | 'sold_month' | 'sold_year' | 'for_lease' | 'leased' | 'appraisal';

const TITLE: Record<ListingListKind, string> = {
  active: 'Active listings',
  under_offer: 'Under offer',
  contract: 'Under contract',
  sold_month: 'Sold this month',
  sold_year: 'Sold this financial year',
  for_lease: 'For lease',
  leased: 'Leased',
  appraisal: 'Appraisals',
};
const SUBTITLE: Partial<Record<ListingListKind, string>> = {
  active: 'For sale, under offer or under contract',
};

/** Pure (tested): the listings for one Home tile. */
export function listingsFor(kind: ListingListKind, listings: Listing[], today: Date, fyStartMonth = 7) {
  const month = monthRange(today);
  const fy = financialYearRange(today, fyStartMonth);
  const soldBetween = (start: string, end: string) => (l: Listing) => {
    const day = soldDay(l);
    return l.stage === 'settled' && !!day && day >= start && day < end;
  };
  const pick: Record<ListingListKind, (l: Listing) => boolean> = {
    active: isActive,
    under_offer: (l) => l.stage === 'under_offer',
    contract: (l) => l.stage === 'settling',
    sold_month: soldBetween(month.start, month.end),
    sold_year: soldBetween(fy.start, fy.end),
    for_lease: (l) => l.stage === 'for_lease',
    leased: (l) => l.stage === 'leased',
    appraisal: (l) => l.stage === 'appraisal',
  };
  const list = listings.filter(pick[kind]);
  // Sold: most recent first.
  return kind === 'sold_month' || kind === 'sold_year' ? list.sort((a, b) => (soldDay(b) ?? '').localeCompare(soldDay(a) ?? '')) : list;
}

export function ListingListScreen() {
  const { show } = useLocalSearchParams<{ show?: string }>();
  const kind: ListingListKind = show && show in TITLE ? (show as ListingListKind) : 'active';
  const re = useRealEstate();
  const business = useBusiness();
  const agency = re.settings.mode === 'agency';
  const list = listingsFor(kind, re.listings, new Date(), business?.financialYearStartMonth ?? 7);
  const agentName = (id: string | null) => re.agents.find((a) => a.id === id)?.name ?? 'Unassigned';
  const sold = kind === 'sold_month' || kind === 'sold_year';
  const lease = kind === 'for_lease' || kind === 'leased';

  return (
    <OwnerScreen>
      <PageHeader title={TITLE[kind]} subtitle={SUBTITLE[kind] ?? `${list.length} propert${list.length === 1 ? 'y' : 'ies'}`} onBack={() => goBack('/realestate/dashboard' as never)} />
      {list.length > 0 && (sold || lease) ? (
        <View style={s.card}>
          {sold ? (
            <>
              <Line label="Sales" value={formatMoney(list.reduce((t, l) => t + (l.salePrice ?? 0), 0), { cents: false })} />
              <Line label="Agency fees (incl. GST)" value={formatMoney(list.reduce((t, l) => t + (l.feeAmount ?? 0), 0), { cents: false })} />
            </>
          ) : (
            <Line label={kind === 'leased' ? 'Rent' : 'Asking rent'} value={`${formatMoney(list.reduce((t, l) => t + (l.weeklyRent ?? 0), 0), { cents: false })} per week`} />
          )}
        </View>
      ) : null}
      {list.length === 0 ? (
        <EmptyState icon={ReIcons.house} message={`Nothing ${TITLE[kind].toLowerCase()} right now.`} />
      ) : (
        list.map((l) => (
          <ListingCard
            key={l.id}
            listing={l}
            who={agency ? `Agent: ${agentName(l.agentId)}` : l.vendorName ? `Vendor: ${l.vendorName}` : ''}
            onPress={() => router.push({ pathname: '/realestate/listing/[id]', params: { id: l.id } } as never)}
          />
        ))
      )}
    </OwnerScreen>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.row}>
      <Text style={[s.body, s.flex]}>{label}</Text>
      <Text style={s.title}>{value}</Text>
    </View>
  );
}
