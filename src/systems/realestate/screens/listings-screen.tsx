// NexGain Real Estate: the owner's Listings page.
//   Search (address, suburb, vendor or agent) and status filters (All, Active,
//   Appraisal, Listed, Under offer, Under contract, Sold).
//   Agencies: a row of agents at the top, each with how many active listings
//   they have. Tap an agent to see their active listings (listings agents add
//   from their own app land here under their name straight away); tap again or
//   "Everyone" to go back to all.
//   Each card shows the vendor (solo) or the agent (agency). "+ Add listing" opens a new one.
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { EmptyState, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { router } from '@/lib/nav';

import { ListingCard, Pills, ReIcons, reStyles as s } from '../components/re-ui';
import { filterListings, isActive } from '../data/numbers';
import { APPROVAL_LABEL, needsAgent, STAGE_LABEL, useRealEstate, type Agent, type Stage } from '../data/realestate';
import { initials } from './agents-screen';

export type StageFilter = Stage | 'all' | 'active';
export const STAGE_FILTERS: { id: StageFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'appraisal', label: STAGE_LABEL.appraisal },
  { id: 'listed', label: STAGE_LABEL.listed },
  { id: 'under_offer', label: STAGE_LABEL.under_offer },
  { id: 'settling', label: STAGE_LABEL.settling },
  { id: 'settled', label: STAGE_LABEL.settled },
  { id: 'for_lease', label: STAGE_LABEL.for_lease },
  { id: 'leased', label: STAGE_LABEL.leased },
];

export function ListingsScreen() {
  const params = useLocalSearchParams<{ stage?: string; agent?: string }>();
  const re = useRealEstate();
  const agency = re.settings.mode === 'agency';
  const [q, setQ] = useState('');
  const [stage, setStage] = useState<StageFilter>(STAGE_FILTERS.some((f) => f.id === params.stage) ? (params.stage as StageFilter) : params.agent ? 'active' : 'all');
  const [agentId, setAgentId] = useState<string>(params.agent ?? 'all');
  const shown = filterListings(re.listings, q, stage, agency ? agentId : 'all', re.agents);
  const agentName = (id: string | null) => re.agents.find((a) => a.id === id)?.name ?? 'Unassigned';
  const agents = re.agents.filter((a) => a.active && a.workerGroup === 'agent');
  const picked = agency ? (re.agents.find((a) => a.id === agentId) ?? null) : null;
  // Agencies: agents' new listings waiting for approval, and listings that need an agent.
  const toApprove = agency ? re.listings.filter((l) => l.approvalStatus === 'pending').sort((a, b) => (a.submittedAt ?? '').localeCompare(b.submittedAt ?? '')) : [];
  const sentBack = agency ? re.listings.filter((l) => l.approvalStatus === 'changes_needed') : [];
  const orphans = agency ? needsAgent(re.listings, re.agents) : [];
  const openListing = (id: string) => router.push({ pathname: '/realestate/listing/[id]', params: { id } } as never);

  function pickAgent(a: Agent | null) {
    if (!a || a.id === agentId) {
      setAgentId('all');
      setStage('all');
    } else {
      setAgentId(a.id);
      setStage('active');
    }
  }

  return (
    <OwnerScreen>
      <PageHeader
        title="Listings"
        right={
          <Pressable onPress={() => router.push({ pathname: '/realestate/listing/[id]', params: { id: 'new' } } as never)} accessibilityRole="button" style={({ pressed }) => [s.addButton, pressed && s.pressed]}>
            <Text style={s.addText}>+ Add listing</Text>
          </Pressable>
        }
      />

      {agency && agents.length > 0 ? (
        <View style={styles.agentsBlock}>
          <Text style={s.section}>Agents</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.agents}>
            <AgentChip label="Everyone" sub={`${re.listings.filter(isActive).length} active`} initialsText="All" selected={!picked} onPress={() => pickAgent(null)} />
            {agents.map((a) => (
              <AgentChip
                key={a.id}
                label={a.name.split(' ')[0]!}
                sub={`${re.listings.filter((l) => l.agentId === a.id && isActive(l)).length} active`}
                initialsText={initials(a.name)}
                selected={picked?.id === a.id}
                onPress={() => pickAgent(a)}
              />
            ))}
          </ScrollView>
        </View>
      ) : null}

      {toApprove.length > 0 ? (
        <View style={[s.card, styles.approveCard]}>
          <View style={s.row}>
            <Text style={[s.title, s.flex]}>Listings to approve</Text>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{toApprove.length} waiting</Text>
            </View>
          </View>
          {toApprove.map((l, i) => (
            <Pressable key={l.id} onPress={() => openListing(l.id)} accessibilityRole="button" style={({ pressed }) => [styles.approveRow, i > 0 && s.divider, pressed && s.pressed]}>
              <View style={s.flex}>
                <Text style={s.title}>{l.address}</Text>
                <Text style={s.small}>
                  {agentName(l.agentId)}
                  {l.submittedAt ? ` · sent ${new Date(l.submittedAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}` : ''}
                </Text>
              </View>
              <Text style={styles.link}>Review ›</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {sentBack.length > 0 ? (
        <Text style={s.muted}>
          {sentBack.length} sent back to the agent for changes: {sentBack.map((l) => l.address).join(', ')}.
        </Text>
      ) : null}
      {orphans.length > 0 ? (
        <View style={[s.card, styles.needsCard]}>
          <Text style={s.title}>Needs agent ({orphans.length})</Text>
          <Text style={s.small}>Their agent left, was removed or moved to staff. Open each one and choose a new listing agent.</Text>
          {orphans.map((l, i) => (
            <Pressable key={l.id} onPress={() => openListing(l.id)} accessibilityRole="button" style={({ pressed }) => [styles.approveRow, i > 0 && s.divider, pressed && s.pressed]}>
              <Text style={[s.body, s.flex]}>{l.address}</Text>
              <Text style={styles.link}>Reassign ›</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {picked ? (
        <View style={[s.card, styles.pickedCard]}>
          <View style={s.row}>
            <View style={s.flex}>
              <Text style={s.title}>
                {picked.name}’s {stage === 'active' ? 'active ' : ''}listings
              </Text>
              <Text style={s.small}>
                {shown.length} listing{shown.length === 1 ? '' : 's'}
                {picked.role ? ` · ${picked.role}` : ''}
              </Text>
            </View>
            <Pressable onPress={() => router.push({ pathname: '/realestate/agent/[id]', params: { id: picked.id } } as never)} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.link}>Profile ›</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <View style={s.search}>
        <Icon name={ReIcons.search} color={C.textSecondary} size={16} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={agency ? 'Search address, vendor or agent' : 'Search address or vendor'}
          placeholderTextColor={C.textMuted}
          accessibilityLabel="Search listings"
          style={s.searchInput}
        />
      </View>
      <Pills options={STAGE_FILTERS} value={stage} onChange={setStage} />

      {shown.length === 0 ? (
        <EmptyState
          icon={ReIcons.house}
          message={
            re.listings.length === 0
              ? agency
                ? 'No listings yet. Tap “+ Add listing”, or your agents can add their own from their app.'
                : 'No listings yet. Tap “+ Add listing” to add your first appraisal or listing.'
              : picked
                ? `${picked.name.split(' ')[0]} has no ${stage === 'active' ? 'active ' : ''}listings${stage === 'active' ? '. Tap “All” to see their others.' : '.'}`
                : 'No listings match.'
          }
        />
      ) : (
        shown.map((l) => (
          <ListingCard
            key={l.id}
            listing={l}
            who={[agency ? `Agent: ${l.agentId ? agentName(l.agentId) : 'Needs agent'}` : l.vendorName ? `Vendor: ${l.vendorName}` : '', l.approvalStatus !== 'approved' ? APPROVAL_LABEL[l.approvalStatus] : ''].filter(Boolean).join(' · ')}
            onPress={() => router.push({ pathname: '/realestate/listing/[id]', params: { id: l.id } } as never)}
          />
        ))
      )}
    </OwnerScreen>
  );
}

function AgentChip({ label, sub, initialsText, selected, onPress }: { label: string; sub: string; initialsText: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${label}, ${sub}`}
      style={({ pressed }) => [styles.agent, selected && styles.agentOn, pressed && s.pressed]}>
      <View style={[styles.avatar, selected && styles.avatarOn]}>
        <Text style={[styles.avatarText, selected && styles.avatarTextOn]}>{initialsText}</Text>
      </View>
      <Text style={styles.agentName} numberOfLines={1}>
        {label}
      </Text>
      <Text style={s.small}>{sub}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  agentsBlock: { gap: Spacing.two },
  agents: { gap: Spacing.two, paddingRight: Spacing.two },
  agent: { width: 92, alignItems: 'center', gap: 4, paddingVertical: Spacing.two + 2, paddingHorizontal: Spacing.one, borderRadius: Radius.large, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  agentOn: { borderColor: C.accent, backgroundColor: C.accentSoft },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accentSoft },
  avatarOn: { backgroundColor: C.accent },
  avatarText: { color: C.accent, fontSize: 15, fontWeight: '800' },
  avatarTextOn: { color: C.onAccent },
  agentName: { color: C.text, fontSize: 14, fontWeight: '600', maxWidth: 84 },
  pickedCard: { borderColor: C.accent },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  approveCard: { borderColor: C.accent },
  needsCard: { borderColor: C.warning, backgroundColor: C.warningSoft },
  approveRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two, minHeight: 48 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: C.accent },
  badgeText: { color: C.onAccent, fontSize: 12, fontWeight: '800' },
});
