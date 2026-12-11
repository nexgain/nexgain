// NexGain Real Estate, agent side: "My listings" (/realestate/my-listings).
//   The agent's own listings with their status (Active, Appraisal, Listed,
//   Under offer, Under contract, Sold), what they've earned this month and
//   "+ Add listing" (the same form as the owner's). Anything they add or change
//   shows on the owner's Listings page under their name straight away.
//   Only works once the owner has added them on the Agents page and linked
//   their staff profile.
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { EmptyState, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';

import { ListingCard, Pills, ReIcons, reStyles as s, Tile, Tiles } from '../components/re-ui';
import { filterListings, isActive } from '../data/numbers';
import { useRealEstate } from '../data/realestate';
import { earnedThisMonth } from './agents-screen';
import { agentMissingText, useMyAgent } from './listing-edit-screen';
import { STAGE_FILTERS, type StageFilter } from './listings-screen';
import { InboxButton } from '@/components/messages/parts';

export function MyListingsScreen() {
  const re = useRealEstate();
  const me = useMyAgent();
  const [q, setQ] = useState('');
  const [stage, setStage] = useState<StageFilter>('all');

  if (!me) {
    return (
      <OwnerScreen>
        <Stack.Screen options={{ headerShown: false }} />
        <PageHeader title="My listings" />
        {re.loaded ? <EmptyState icon={ReIcons.house} message={agentMissingText(re)} /> : <Text style={s.muted}>Loading…</Text>}
      </OwnerScreen>
    );
  }

  const mine = re.listings.filter((l) => l.agentId === me.id);
  const shown = filterListings(mine, q, stage);
  const month = earnedThisMonth(re, me.id);

  return (
    <OwnerScreen>
      <Stack.Screen options={{ headerShown: false }} />
      <PageHeader
        title="My listings"
        subtitle={`${me.name} · ${me.splitPercent}% of each agency fee`}
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Pressable onPress={() => router.push({ pathname: '/realestate/my-listing/[id]', params: { id: 'new' } } as never)} accessibilityRole="button" style={({ pressed }) => [s.addButton, pressed && s.pressed]}>
              <Text style={s.addText}>+ Add listing</Text>
            </Pressable>
            <InboxButton />
          </View>
        }
      />
      <Tiles columns={3}>
        <Tile label="Active" value={String(mine.filter(isActive).length)} onPress={() => setStage('active')} />
        <Tile label="Under contract" value={String(mine.filter((l) => l.stage === 'settling').length)} onPress={() => setStage('settling')} />
        <Tile label="Earned this month" value={formatMoney(month.earned, { cents: false })} onPress={() => setStage('settled')} />
      </Tiles>
      <View style={s.search}>
        <Icon name={ReIcons.search} color={C.textSecondary} size={16} />
        <TextInput value={q} onChangeText={setQ} placeholder="Search address or vendor" placeholderTextColor={C.textMuted} accessibilityLabel="Search my listings" style={s.searchInput} />
      </View>
      <Pills options={STAGE_FILTERS} value={stage} onChange={setStage} />
      {shown.length === 0 ? (
        <EmptyState
          icon={ReIcons.house}
          message={mine.length === 0 ? 'No listings yet. Tap “+ Add listing” to add a property you’re working on. Your agency sees it straight away.' : 'No listings match. Try “All”.'}
        />
      ) : (
        shown.map((l) => (
          <ListingCard
            key={l.id}
            listing={l}
            who={
              l.approvalStatus === 'pending'
                ? 'Waiting for Owner approval'
                : l.approvalStatus === 'changes_needed'
                  ? `Changes needed: ${l.rejectionReason}`
                  : l.vendorName
                    ? `Vendor: ${l.vendorName}`
                    : ''
            }
            onPress={() => router.push({ pathname: '/realestate/my-listing/[id]', params: { id: l.id } } as never)}
          />
        ))
      )}
    </OwnerScreen>
  );
}
