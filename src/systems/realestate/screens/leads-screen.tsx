// NexGain Real Estate: Leads. Buyers and sellers (name, phone, email, what
// they want, the property they attended), with Call and Email buttons. After
// you call or email someone, tap "Called" and the next follow-up moves on by
// their follow-up days automatically; each morning NexGain reminds you who's
// due ("Leads to call today", like the job reminders in the trades system).
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { EmptyState, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { router } from '@/lib/nav';

import { Pills, ReIcons, reStyles as s } from '../components/re-ui';
import { dayKey, fromDayKey, leadsToCall } from '../data/numbers';
import { LEAD_KIND_LABEL, LEAD_STATUS_LABEL, markContacted, useRealEstate, type Lead } from '../data/realestate';

type Filter = 'due' | 'open' | 'closed';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'due', label: 'To call' },
  { id: 'open', label: 'All open' },
  { id: 'closed', label: 'Won / lost' },
];

const dueText = (lead: Lead, today: string) => {
  if (!lead.nextFollowUp) return '';
  if (lead.nextFollowUp < today) return `Follow-up overdue (${fromDayKey(lead.nextFollowUp).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })})`;
  if (lead.nextFollowUp === today) return 'Call today';
  return `Next call ${fromDayKey(lead.nextFollowUp).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}`;
};

export function LeadsScreen() {
  const re = useRealEstate();
  const today = dayKey(new Date());
  const due = leadsToCall(re.leads, today);
  const [filter, setFilter] = useState<Filter>(due.length > 0 ? 'due' : 'open');
  const [message, setMessage] = useState<string | null>(null);
  const list =
    filter === 'due'
      ? due
      : filter === 'open'
        ? re.leads.filter((l) => l.status !== 'won' && l.status !== 'lost').sort((a, b) => (a.nextFollowUp ?? '9999').localeCompare(b.nextFollowUp ?? '9999'))
        : re.leads.filter((l) => l.status === 'won' || l.status === 'lost');

  async function contacted(lead: Lead) {
    const e = await markContacted(lead);
    setMessage(e ?? `Noted. Next follow-up with ${lead.name.split(' ')[0]} in ${lead.followUpDays} day${lead.followUpDays === 1 ? '' : 's'}.`);
  }

  return (
    <OwnerScreen>
      <PageHeader
        title="Leads"
        subtitle={due.length ? `${due.length} to call today` : 'Nobody to call today'}
        right={
          <Pressable onPress={() => router.push({ pathname: '/realestate/lead/[id]', params: { id: 'new' } } as never)} accessibilityRole="button" style={({ pressed }) => [s.addButton, pressed && s.pressed]}>
            <Text style={s.addText}>+ Add lead</Text>
          </Pressable>
        }
      />
      <Pills options={FILTERS} value={filter} onChange={setFilter} />
      {message ? <Text style={s.muted}>{message}</Text> : null}
      {list.length === 0 ? (
        <EmptyState icon={ReIcons.person} message={re.leads.length === 0 ? 'No leads yet. Add buyers from your open homes and sellers who want an appraisal.' : 'Nobody here.'} />
      ) : (
        <View style={s.listCard}>
          {list.map((l, i) => {
            const listing = re.listings.find((x) => x.id === l.listingId);
            const when = dueText(l, today);
            return (
              <View key={l.id} style={[styles.lead, i > 0 && s.divider]}>
                <Pressable onPress={() => router.push({ pathname: '/realestate/lead/[id]', params: { id: l.id } } as never)} accessibilityRole="button" style={s.flex}>
                  <Text style={s.title}>{l.name}</Text>
                  <Text style={s.muted} numberOfLines={2}>
                    {[LEAD_KIND_LABEL[l.kind], listing ? `attended ${listing.address}` : null, l.wants || null].filter(Boolean).join(' · ')}
                  </Text>
                  <Text style={[s.small, l.nextFollowUp && l.nextFollowUp < today ? s.danger : null]}>
                    {[LEAD_STATUS_LABEL[l.status], when].filter(Boolean).join(' · ')}
                  </Text>
                  {l.status !== 'won' && l.status !== 'lost' ? (
                    <Pressable onPress={() => contacted(l)} accessibilityRole="button" hitSlop={6} style={styles.called}>
                      <Text style={styles.calledText}>Called / emailed</Text>
                    </Pressable>
                  ) : null}
                </Pressable>
                {l.phone ? (
                  <Pressable onPress={() => Linking.openURL(`tel:${l.phone.replace(/[^\d+]/g, '')}`).catch(() => {})} accessibilityRole="button" accessibilityLabel={`Call ${l.name}`} style={s.circle}>
                    <Icon name={ReIcons.phone} color={C.accent} size={18} />
                  </Pressable>
                ) : null}
                {l.email ? (
                  <Pressable onPress={() => Linking.openURL(`mailto:${l.email}`).catch(() => {})} accessibilityRole="button" accessibilityLabel={`Email ${l.name}`} style={s.circle}>
                    <Icon name={ReIcons.mail} color={C.accent} size={18} />
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </View>
      )}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  lead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three - 4 },
  called: { marginTop: 4, alignSelf: 'flex-start' },
  calledText: { color: C.accent, fontSize: 13, fontWeight: '700' },
});
