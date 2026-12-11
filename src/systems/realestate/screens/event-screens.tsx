// NexGain Real Estate: the schedule.
//   Agents (agency): their own calendar, /realestate/my-schedule (a tab), with
//     /realestate/my-event/new or /<id> to add or edit an appointment.
//   Solo agents (the owner runs the open homes): /realestate/schedule and
//     /realestate/event/... Agency owners have no schedule of their own; they
//     see each agent's schedule read-only on the agent's profile.
//
//   ScheduleScreen   a calendar with a Day / Week view. Settlement dates from
//                    Sold listings appear automatically.
//   EventEditScreen  type (Open home, Private inspection, Appraisal, Auction,
//                    Settlement, Other), the listing (needed for an open home,
//                    inspection or auction), day, start and end time, notes and,
//                    for an open home, how many groups came through.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { SelectBox } from '@/components/owner/employee-ui';
import { DateField, FormField, SwitchRow, TextField, TimeField } from '@/components/owner/form';
import { Button, Card, EmptyState, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { router } from '@/lib/nav';

import { ReIcons, reStyles as s, ScheduleRow } from '../components/re-ui';
import { dayKey, fromDayKey } from '../data/numbers';
import { deleteEvent, EVENT_KIND_LABEL, saveEvent, useRealEstate, type EventDraft, type EventKind, type Listing, type ReEvent } from '../data/realestate';
import { agentMissingText, useMyAgent } from './listing-edit-screen';
import { InboxButton } from '@/components/messages/parts';

export type ScheduleMode = 'owner' | 'agent';
const PATHS: Record<ScheduleMode, { list: string; edit: string }> = {
  owner: { list: '/realestate/schedule', edit: '/realestate/event/[id]' },
  agent: { list: '/realestate/my-schedule', edit: '/realestate/my-event/[id]' },
};

/** The types to choose from (older "Call" / "Meeting" appointments still show). */
const KINDS: EventKind[] = ['open_home', 'inspection', 'appraisal', 'auction', 'settlement', 'other'];
/** These must be at one of the agent's listings. */
export const NEEDS_LISTING: EventKind[] = ['open_home', 'inspection', 'auction'];

const pad = (n: number) => String(n).padStart(2, '0');
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const mondayOf = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));

export type CalendarItem = { id: string; day: string; at: string; time: string; title: string; detail: string; eventId: string | null; listingId: string | null };

/** Appointments plus settlement dates from Sold listings, as calendar items (pure; tested). */
export function calendarItems(events: ReEvent[], listings: Listing[], addressOf: (id: string | null) => string | undefined): CalendarItem[] {
  const items: CalendarItem[] = events.map((e) => ({
    id: e.id,
    day: dayKey(new Date(e.startsAt)),
    at: e.startsAt,
    time: `${timeOf(e.startsAt)}${e.endsAt ? ` – ${timeOf(e.endsAt)}` : ''}`,
    title: e.title || EVENT_KIND_LABEL[e.kind],
    detail: [EVENT_KIND_LABEL[e.kind], addressOf(e.listingId), e.kind === 'open_home' && e.groupsCount != null ? `${e.groupsCount} groups` : null].filter(Boolean).join(' · '),
    eventId: e.id,
    listingId: e.listingId,
  }));
  // A settlement already booked by hand isn't shown twice.
  const booked = new Set(events.filter((e) => e.kind === 'settlement' && e.listingId).map((e) => `${e.listingId}|${dayKey(new Date(e.startsAt))}`));
  for (const l of listings) {
    if (l.stage !== 'settled' || !l.settlementDate || booked.has(`${l.id}|${l.settlementDate}`)) continue;
    items.push({ id: `settle-${l.id}`, day: l.settlementDate, at: `${l.settlementDate}T00:00:00`, time: 'All day', title: `Settlement – ${l.address}`, detail: 'Settlement (from the sold listing)', eventId: null, listingId: l.id });
  }
  return items.sort((a, b) => a.at.localeCompare(b.at));
}

export function ScheduleScreen({ mode = 'owner' }: { mode?: ScheduleMode }) {
  const re = useRealEstate();
  const me = useMyAgent();
  const [view, setView] = useState<'day' | 'week'>('week');
  const [selected, setSelected] = useState(() => dayKey(new Date()));
  const today = dayKey(new Date());
  const agentSide = mode === 'agent';
  const paths = PATHS[mode];

  if (agentSide && !me) {
    return (
      <OwnerScreen>
        <Stack.Screen options={{ headerShown: false }} />
        <PageHeader title="Schedule" />
        <Text style={s.muted}>{agentMissingText(re)}</Text>
      </OwnerScreen>
    );
  }

  const mine = (agentId: string | null) => !agentSide || agentId === me?.id;
  const listings = re.listings.filter((l) => !agentSide || l.agentId === me?.id || l.secondAgentId === me?.id);
  const items = calendarItems(
    re.events.filter((e) => mine(e.agentId)),
    listings,
    (id) => re.listings.find((l) => l.id === id)?.address,
  );
  const sel = fromDayKey(selected);
  const monday = mondayOf(sel);
  const week = Array.from({ length: 7 }, (_, i) => dayKey(addDays(monday, i)));
  const shown = view === 'day' ? items.filter((x) => x.day === selected) : items.filter((x) => x.day >= week[0]! && x.day <= week[6]!);
  const days = view === 'day' ? [selected] : week.filter((d) => shown.some((x) => x.day === d));
  const move = (n: number) => setSelected(dayKey(addDays(sel, view === 'day' ? n : n * 7)));
  const open = (x: CalendarItem) =>
    x.eventId
      ? router.push({ pathname: paths.edit, params: { id: x.eventId } } as never)
      : x.listingId
        ? router.push({ pathname: agentSide ? '/realestate/my-listing/[id]' : '/realestate/listing/[id]', params: { id: x.listingId } } as never)
        : undefined;

  return (
    <OwnerScreen>
      {agentSide ? <Stack.Screen options={{ headerShown: false }} /> : null}
      <PageHeader
        title="Schedule"
        subtitle="Open homes, inspections, appraisals, auctions and settlements"
        onBack={agentSide ? undefined : () => goBack('/realestate/dashboard' as never)}
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Pressable onPress={() => router.push({ pathname: paths.edit, params: { id: 'new', day: selected } } as never)} accessibilityRole="button" style={({ pressed }) => [s.addButton, pressed && s.pressed]}>
              <Text style={s.addText}>+ Add</Text>
            </Pressable>
            {/* Agents: Messages, with the unread badge. */}
            {agentSide ? <InboxButton /> : null}
          </View>
        }
      />

      <View style={styles.segment} accessibilityRole="tablist">
        {(['day', 'week'] as const).map((v) => (
          <Pressable key={v} onPress={() => setView(v)} accessibilityRole="tab" accessibilityState={{ selected: view === v }} style={[styles.segmentItem, view === v && styles.segmentOn]}>
            <Text style={[styles.segmentText, view === v && styles.segmentTextOn]}>{v === 'day' ? 'Day' : 'Week'}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.nav}>
        <Pressable onPress={() => move(-1)} accessibilityRole="button" accessibilityLabel={view === 'day' ? 'Previous day' : 'Previous week'} hitSlop={8} style={styles.arrow}>
          <Text style={styles.arrowText}>‹</Text>
        </Pressable>
        <Text style={[s.title, styles.navTitle]}>
          {view === 'day'
            ? sel.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })
            : `${fromDayKey(week[0]!).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })} – ${fromDayKey(week[6]!).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}`}
        </Text>
        <Pressable onPress={() => move(1)} accessibilityRole="button" accessibilityLabel={view === 'day' ? 'Next day' : 'Next week'} hitSlop={8} style={styles.arrow}>
          <Text style={styles.arrowText}>›</Text>
        </Pressable>
      </View>

      <View style={styles.strip}>
        {week.map((d) => {
          const date = fromDayKey(d);
          const count = items.filter((x) => x.day === d).length;
          const on = d === selected;
          return (
            <Pressable
              key={d}
              onPress={() => {
                setSelected(d);
                setView('day');
              }}
              accessibilityRole="button"
              accessibilityLabel={`${date.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })}, ${count} appointment${count === 1 ? '' : 's'}`}
              style={[styles.dayCell, on && styles.dayOn, d === today && !on && styles.dayToday]}>
              <Text style={[styles.dayName, on && styles.dayTextOn]}>{date.toLocaleDateString('en-AU', { weekday: 'narrow' })}</Text>
              <Text style={[styles.dayNum, on && styles.dayTextOn]}>{date.getDate()}</Text>
              <View style={[styles.dot, count > 0 && (on ? styles.dotOnSelected : styles.dotOn)]} />
            </Pressable>
          );
        })}
      </View>
      {selected !== today ? (
        <Pressable onPress={() => setSelected(today)} accessibilityRole="button" style={styles.todayLink}>
          <Text style={styles.link}>Back to today</Text>
        </Pressable>
      ) : null}

      {days.length === 0 ? (
        <EmptyState icon={ReIcons.calendar} message={view === 'day' ? 'Nothing booked this day. Tap “+ Add” to book an open home, inspection or appraisal.' : 'Nothing booked this week.'} />
      ) : (
        days.map((d) => {
          const list = shown.filter((x) => x.day === d);
          return (
            <View key={d} style={s.listCard}>
              <Text style={styles.day}>{d === today ? 'Today' : fromDayKey(d).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
              {list.length === 0 ? <Text style={[s.muted, styles.empty]}>Nothing booked.</Text> : null}
              {list.map((x, i) => (
                <ScheduleRow key={x.id} first={i === 0} time={x.time} title={x.title} detail={x.detail} onPress={x.eventId || x.listingId ? () => open(x) : undefined} />
              ))}
            </View>
          );
        })
      )}
    </OwnerScreen>
  );
}

export function EventEditScreen({ mode = 'owner' }: { mode?: ScheduleMode }) {
  const { id, listing, day } = useLocalSearchParams<{ id: string; listing?: string; day?: string }>();
  const re = useRealEstate();
  const me = useMyAgent();
  const existing = re.events.find((e) => e.id === id) ?? null;
  if ((id !== 'new' && !existing) || (mode === 'agent' && !me)) {
    return (
      <OwnerScreen>
        {mode === 'agent' ? <Stack.Screen options={{ headerShown: false }} /> : null}
        <PageHeader title="Appointment" onBack={() => goBack(PATHS[mode].list as never)} />
        <Text style={s.muted}>{mode === 'agent' && !me ? agentMissingText(re) : re.loaded ? 'This appointment wasn’t found.' : 'Loading…'}</Text>
      </OwnerScreen>
    );
  }
  return <EventForm key={existing?.id ?? 'new'} existing={existing} listingId={listing ?? null} day={day ?? null} mode={mode} myAgentId={me?.id ?? null} />;
}

function EventForm({ existing, listingId, day, mode, myAgentId }: { existing: ReEvent | null; listingId: string | null; day: string | null; mode: ScheduleMode; myAgentId: string | null }) {
  const re = useRealEstate();
  const agentSide = mode === 'agent';
  const agency = re.settings.mode === 'agency';
  const listPath = PATHS[mode].list as never;
  // A new appointment: the chosen day, an hour from now (worked out once, when the form opens).
  const [start] = useState(() => {
    if (existing) return new Date(existing.startsAt);
    const soon = new Date(Date.now() + 3600_000);
    if (!day) return soon;
    const d = fromDayKey(day);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), soon.getHours(), 0);
  });
  const [d, setD] = useState<EventDraft>(
    existing
      ? { ...existing }
      : { id: null, agentId: agentSide ? myAgentId : null, listingId, kind: listingId ? 'open_home' : 'appraisal', title: '', startsAt: start.toISOString(), endsAt: null, notes: '', done: false, groupsCount: null },
  );
  const end = existing?.endsAt ? new Date(existing.endsAt) : new Date(start.getTime() + 30 * 60000);
  const [date, setDate] = useState(new Date(start.getFullYear(), start.getMonth(), start.getDate()));
  const [from, setFrom] = useState(`${pad(start.getHours())}:${pad(Math.floor(start.getMinutes() / 15) * 15)}`);
  const [to, setTo] = useState(`${pad(end.getHours())}:${pad(Math.floor(end.getMinutes() / 15) * 15)}`);
  const [groups, setGroups] = useState(existing?.groupsCount != null ? String(existing.groupsCount) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (changes: Partial<EventDraft>) => setD((x) => ({ ...x, ...changes }));

  const listings = re.listings.filter((l) => l.stage !== 'withdrawn' && (!agentSide || l.agentId === myAgentId || l.secondAgentId === myAgentId));
  const kinds = KINDS.includes(d.kind) ? KINDS : [...KINDS, d.kind];
  const needsListing = NEEDS_LISTING.includes(d.kind);

  async function save() {
    setError(null);
    if (needsListing && !d.listingId) return setError(`Choose the listing for this ${EVENT_KIND_LABEL[d.kind].toLowerCase()}.`);
    const [h, m] = from.split(':').map(Number);
    const [eh, em] = to.split(':').map(Number);
    const startsAt = new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m);
    const endsAt = new Date(date.getFullYear(), date.getMonth(), date.getDate(), eh, em);
    if (endsAt <= startsAt) return setError('The end time is before the start time.');
    const g = groups.trim() === '' ? null : Number(groups);
    if (g !== null && (!Number.isInteger(g) || g < 0 || g > 1000)) return setError('Check the number of groups.');
    setBusy(true);
    const e = await saveEvent({ ...d, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), groupsCount: d.kind === 'open_home' ? g : null });
    setBusy(false);
    if (e) return setError(/own listings/i.test(e) ? 'Choose one of your own listings.' : e);
    goBack(listPath);
  }

  async function remove() {
    if (!existing) return;
    setConfirmDelete(false);
    const e = await deleteEvent(existing.id);
    if (e) return setError(e);
    goBack(listPath);
  }

  return (
    <OwnerScreen>
      {agentSide ? <Stack.Screen options={{ headerShown: false }} /> : null}
      <PageHeader title={existing ? 'Appointment' : 'Add to schedule'} onBack={() => goBack(listPath)} />
      <Card title="What" icon={OwnerIcons.calendar}>
        <View style={styles.chips}>
          {kinds.map((k) => (
            <Pressable key={k} onPress={() => set({ kind: k })} accessibilityRole="radio" accessibilityState={{ selected: d.kind === k }} style={[styles.chip, d.kind === k && styles.chipOn]}>
              <Text style={[styles.chipText, d.kind === k && styles.chipTextOn]}>{EVENT_KIND_LABEL[k]}</Text>
            </Pressable>
          ))}
        </View>
        <FormField label={needsListing ? 'Listing' : 'Listing (optional)'}>
          {listings.length === 0 ? (
            <Text style={s.muted}>{agentSide ? 'Add a listing first (Listings tab).' : 'No listings yet.'}</Text>
          ) : (
            <SelectBox
              label="Listing"
              value={d.listingId ?? ''}
              options={['', ...listings.map((l) => l.id)]}
              display={(v) => (v ? (listings.find((l) => l.id === v)?.address ?? 'Listing') : needsListing ? 'Choose a listing' : 'None')}
              onChange={(v) => set({ listingId: v || null })}
            />
          )}
        </FormField>
        <FormField label="Title (optional)">
          <TextField value={d.title} onChangeText={(t) => set({ title: t })} placeholder={`e.g. ${EVENT_KIND_LABEL[d.kind]} with the vendor`} accessibilityLabel="Title" />
        </FormField>
        {!agentSide && agency && re.agents.length > 0 ? (
          <FormField label="Agent">
            <SelectBox
              label="Agent"
              value={d.agentId ?? ''}
              options={['', ...re.agents.filter((a) => a.active).map((a) => a.id)]}
              display={(v) => (v ? (re.agents.find((a) => a.id === v)?.name ?? v) : 'Me')}
              onChange={(v) => set({ agentId: v || null })}
            />
          </FormField>
        ) : null}
      </Card>
      <Card title="When" icon={OwnerIcons.clock}>
        <FormField label="Day">
          <DateField label="Day" value={date} onChange={setDate} />
        </FormField>
        <View style={styles.pair}>
          <FormField label="Start" style={styles.flex}>
            <TimeField label="Start" value={from} onChange={setFrom} />
          </FormField>
          <FormField label="End" style={styles.flex}>
            <TimeField label="End" value={to} onChange={setTo} />
          </FormField>
        </View>
        {d.kind === 'open_home' ? (
          <FormField label="Groups through (optional)">
            <TextField value={groups} onChangeText={(t) => setGroups(t.replace(/\D/g, ''))} keyboardType="number-pad" placeholder="e.g. 12" accessibilityLabel="Groups through" />
          </FormField>
        ) : null}
        <FormField label="Notes">
          <TextField value={d.notes} onChangeText={(t) => set({ notes: t })} multiline accessibilityLabel="Notes" />
        </FormField>
        {existing ? <SwitchRow label="Done" value={d.done} onChange={(done) => set({ done })} /> : null}
      </Card>
      {error ? <Text style={s.danger}>{error}</Text> : null}
      <Button label={busy ? 'Saving…' : existing ? 'Save' : 'Add'} onPress={save} disabled={busy} />
      {existing ? <Button label="Delete" variant="secondary" onPress={() => setConfirmDelete(true)} /> : null}
      <ConfirmDialog visible={confirmDelete} message="Delete this appointment?" confirmLabel="Delete" onConfirm={remove} onCancel={() => setConfirmDelete(false)} />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  day: { color: C.textSecondary, fontSize: 13, fontWeight: '700', paddingTop: Spacing.three - 4 },
  empty: { paddingVertical: Spacing.two },
  pair: { flexDirection: 'row', gap: Spacing.two },
  flex: { flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { minHeight: 38, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.pill, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, justifyContent: 'center' },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { color: C.text, fontSize: 13, fontWeight: '600' },
  chipTextOn: { color: C.onAccent },
  segment: { flexDirection: 'row', borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, overflow: 'hidden' },
  segmentItem: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface },
  segmentOn: { backgroundColor: C.text },
  segmentText: { color: C.text, fontSize: 14, fontWeight: '600' },
  segmentTextOn: { color: C.surface },
  nav: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  navTitle: { flex: 1, textAlign: 'center' },
  arrow: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  arrowText: { color: C.text, fontSize: 22, fontWeight: '600', marginTop: -2 },
  strip: { flexDirection: 'row', gap: 6 },
  dayCell: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: Spacing.two, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  dayOn: { backgroundColor: C.accent, borderColor: C.accent },
  dayToday: { borderColor: C.accent },
  dayName: { color: C.textSecondary, fontSize: 12, fontWeight: '600' },
  dayNum: { color: C.text, fontSize: 16, fontWeight: '800' },
  dayTextOn: { color: C.onAccent },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'transparent' },
  dotOn: { backgroundColor: C.accent },
  dotOnSelected: { backgroundColor: C.onAccent },
  todayLink: { alignSelf: 'center', minHeight: 32, justifyContent: 'center' },
  link: { color: C.accent, fontSize: 14, fontWeight: '600' },
});
