// NexGain Delivery & Logistics, owner: Calendar (a tab).
//   Day / Week / Month. Inbound = deliveries arriving at the depot from
//   clients (Expected -> Arrived). Outbound = parcels going out
//   (Expected -> Arrived -> Loaded -> Out -> Delivered / Failed).
//   Day: alerts (failed, not given to a driver, inbound running late), the
//   inbound list, parcels by status; tick parcels to assign a driver or move them on.
//   Add parcels by hand, import a manifest CSV, or add an expected delivery.
import { useMemo, useState } from 'react';
import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { OptionSheet } from '@/components/owner/form';
import { Button, Card, EmptyState, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { addDaysKey, localParts, todayKey } from '@/data/business-time';

import { DlIcons, dlStyles as st, ListRow, Message, Pills, SampleBanner, Section, StatusTag, Tag } from '../components/dl-ui';
import { saveInbound, updateParcels, useDelivery } from '../data/delivery';
import { shortDay } from '../data/numbers';
import { weekStartKey } from '../data/shift-logic';
import { parcelsOn } from '../data/stats';
import { PARCEL_STATUS_LABEL, PARCEL_STATUSES, type Parcel, type ParcelStatus } from '../data/types';

type View3 = 'day' | 'week' | 'month';
type Filter = 'all' | ParcelStatus | 'unassigned';

export function CalendarScreen() {
  const d = useDelivery();
  const today = todayKey();
  const [view, setView] = useState<View3>('day');
  const [day, setDay] = useState(today);
  const [filter, setFilter] = useState<Filter>('all');
  const [picked, setPicked] = useState<string[]>([]);
  const [sheet, setSheet] = useState<'driver' | 'status' | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const name = (id: string | null) => d.drivers.find((x) => x.employeeId === id)?.name ?? null;
  const client = (id: string | null) => d.clients.find((c) => c.id === id)?.name ?? null;

  const dayParcels = useMemo(() => parcelsOn(d.parcels, day), [d.parcels, day]);
  const shown = dayParcels.filter((p) => (filter === 'all' ? true : filter === 'unassigned' ? !p.employeeId : p.status === filter));
  const inbound = d.inbound.filter((x) => x.expectedOn === day);
  const count = (s: ParcelStatus) => dayParcels.filter((p) => p.status === s).length;
  const unassigned = dayParcels.filter((p) => !p.employeeId && (p.status === 'expected' || p.status === 'arrived'));
  const nowTime = localParts(new Date().toISOString()).time;
  const late = inbound.filter((x) => x.status === 'expected' && day <= today && (day < today || (x.expectedTime && x.expectedTime < nowTime)));
  const step = view === 'day' ? 1 : view === 'week' ? 7 : 30;

  async function bulk(changes: Partial<Pick<Parcel, 'employeeId' | 'status'>>, what: string) {
    const ids = picked;
    const err = await updateParcels(ids, changes);
    setMessage(err ? { text: err, tone: 'error' } : { text: `${ids.length} parcel${ids.length === 1 ? '' : 's'} ${what}.`, tone: 'ok' });
    if (!err) setPicked([]);
  }

  return (
    <OwnerScreen>
      <PageHeader title="Calendar" subtitle="Parcels coming in and going out." />
      {d.sample ? <SampleBanner onSettings={() => router.push('/delivery/settings' as Href)} /> : null}
      <Message text={message?.text ?? null} tone={message?.tone} />
      <Pills
        options={[
          { id: 'day', label: 'Day' },
          { id: 'week', label: 'Week' },
          { id: 'month', label: 'Month' },
        ]}
        value={view}
        onChange={setView}
      />
      <View style={styles.nav}>
        <Pressable onPress={() => setDay(addDaysKey(day, -step))} accessibilityRole="button" accessibilityLabel="Earlier" style={styles.navBtn}>
          <Text style={styles.navText}>‹</Text>
        </Pressable>
        <Pressable onPress={() => setDay(today)} accessibilityRole="button" style={st.flex}>
          <Text style={styles.navTitle}>
            {view === 'day' ? (day === today ? `Today · ${shortDay(day)}` : shortDay(day)) : view === 'week' ? `Week of ${shortDay(weekStartKey(day))}` : new Date(`${day}T00:00:00`).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' })}
          </Text>
          {day !== today ? <Text style={styles.navToday}>Back to today</Text> : null}
        </Pressable>
        <Pressable onPress={() => setDay(addDaysKey(day, step))} accessibilityRole="button" accessibilityLabel="Later" style={styles.navBtn}>
          <Text style={styles.navText}>›</Text>
        </Pressable>
      </View>

      <View style={st.buttons}>
        <View style={st.flex}>
          <Button fill label="Add parcels" icon={DlIcons.plus} onPress={() => router.push({ pathname: '/delivery/parcel-add', params: { day } } as Href)} />
        </View>
        <View style={st.flex}>
          <Button fill variant="secondary" label="Import manifest" icon={DlIcons.upload} onPress={() => router.push({ pathname: '/delivery/manifests', params: { day } } as Href)} />
        </View>
      </View>

      {view === 'week' ? (
        <WeekView start={weekStartKey(day)} onPick={(k) => (setDay(k), setView('day'))} />
      ) : view === 'month' ? (
        <MonthView month={day.slice(0, 7)} onPick={(k) => (setDay(k), setView('day'))} />
      ) : (
        <>
          {late.length || unassigned.length || count('failed') ? (
            <Card title="Alerts" icon={DlIcons.warn}>
              <View>
                {late.map((x, i) => (
                  <ListRow key={x.id} first={i === 0} tone="warn" icon={DlIcons.warn} title={`${client(x.clientId) ?? 'A delivery'} hasn’t arrived`} detail={`Expected ${x.expectedTime || 'today'} · ${x.parcelCount} parcels`} onPress={() => router.push(`/delivery/inbound/${x.id}` as Href)} />
                ))}
                {unassigned.length ? <ListRow first={late.length === 0} tone="warn" icon={DlIcons.people} title={`${unassigned.length} not given to a driver`} detail="Tick them below and choose a driver." onPress={() => setFilter('unassigned')} /> : null}
                {count('failed') ? <ListRow first={late.length === 0 && !unassigned.length} tone="danger" icon={DlIcons.cross} title={`${count('failed')} failed`} detail="See the reasons, then re-book or return them." onPress={() => setFilter('failed')} /> : null}
              </View>
            </Card>
          ) : null}

          <Section title="Inbound" right={<Button label="+ Expected" variant="secondary" onPress={() => router.push({ pathname: '/delivery/inbound/[id]', params: { id: 'new', day } } as Href)} />} />
          <Card>
            {inbound.length === 0 ? (
              <Text style={st.muted}>Nothing expected at the depot this day.</Text>
            ) : (
              <View>
                {inbound.map((x, i) => (
                  <ListRow
                    key={x.id}
                    first={i === 0}
                    icon={DlIcons.box}
                    title={`${client(x.clientId) ?? 'Delivery'} · ${x.parcelCount} parcels`}
                    detail={[x.expectedTime && `Expected ${x.expectedTime}`, x.reference, x.notes].filter(Boolean).join(' · ')}
                    right={
                      x.status === 'expected' ? (
                        <Button label="Arrived" onPress={async () => setMessage((await saveInbound({ ...x, status: 'arrived' })) ? { text: 'Couldn’t save.', tone: 'error' } : { text: 'Marked as arrived.', tone: 'ok' })} />
                      ) : (
                        <Tag text={x.status === 'arrived' ? 'Arrived' : 'Cancelled'} tone={x.status === 'arrived' ? 'success' : 'neutral'} />
                      )
                    }
                    onPress={() => router.push(`/delivery/inbound/${x.id}` as Href)}
                  />
                ))}
              </View>
            )}
          </Card>

          <Section title={`Outbound (${dayParcels.length})`} />
          <Pills
            options={[
              { id: 'all', label: `All (${dayParcels.length})` },
              { id: 'unassigned', label: `No driver (${dayParcels.filter((p) => !p.employeeId).length})` },
              ...PARCEL_STATUSES.map((s) => ({ id: s, label: `${PARCEL_STATUS_LABEL[s]} (${count(s)})` })),
            ]}
            value={filter}
            onChange={(f) => (setFilter(f), setPicked([]))}
          />
          {picked.length ? (
            <View style={st.buttons}>
              <View style={st.flex}>
                <Button fill label={`Assign ${picked.length}`} onPress={() => setSheet('driver')} />
              </View>
              <View style={st.flex}>
                <Button fill variant="secondary" label="Set status" onPress={() => setSheet('status')} />
              </View>
            </View>
          ) : shown.length ? (
            <Text style={st.small}>Tap the box next to parcels to assign them or change their status. Tap a parcel to open it.</Text>
          ) : null}
          <Card>
            {shown.length === 0 ? (
              <EmptyState icon={DlIcons.box} message="No parcels here. Add them by hand or import a manifest." />
            ) : (
              <View>
                {shown.length > 1 ? (
                  <Pressable onPress={() => setPicked(picked.length === shown.length ? [] : shown.map((p) => p.id))} accessibilityRole="button" style={styles.selectAll}>
                    <Text style={st.link}>{picked.length === shown.length ? 'Untick all' : `Tick all ${shown.length}`}</Text>
                  </Pressable>
                ) : null}
                {shown.slice(0, 300).map((p, i) => {
                  const on = picked.includes(p.id);
                  return (
                    <View key={p.id} style={[styles.parcel, i > 0 && st.divider]}>
                      <Pressable onPress={() => setPicked((l) => (on ? l.filter((x) => x !== p.id) : [...l, p.id]))} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`Select ${p.barcode}`} hitSlop={8} style={[styles.box, on && styles.boxOn]}>
                        {on ? <Text style={styles.tick}>✓</Text> : null}
                      </Pressable>
                      <Pressable onPress={() => router.push(`/delivery/parcel/${p.id}` as Href)} accessibilityRole="button" style={({ pressed }) => [st.flex, pressed && st.pressed]}>
                        <Text style={st.title} numberOfLines={1}>
                          {p.address || p.barcode}
                          {p.suburb ? `, ${p.suburb}` : ''}
                        </Text>
                        <Text style={st.muted} numberOfLines={1}>
                          {[p.barcode, client(p.clientId) ?? p.senderName, name(p.employeeId) ?? 'No driver', p.failedReason].filter(Boolean).join(' · ')}
                        </Text>
                      </Pressable>
                      <StatusTag status={p.status} />
                    </View>
                  );
                })}
                {shown.length > 300 ? <Text style={st.small}>Showing the first 300. Use the filters to narrow it down.</Text> : null}
              </View>
            )}
          </Card>
        </>
      )}

      <OptionSheet
        visible={sheet === 'driver'}
        title={`Give ${picked.length} parcel${picked.length === 1 ? '' : 's'} to`}
        options={['No driver', ...d.drivers.map((x) => x.name)]}
        value={null}
        onClose={() => setSheet(null)}
        onSelect={(n) => bulk({ employeeId: d.drivers.find((x) => x.name === n)?.employeeId ?? null }, n === 'No driver' ? 'taken off their driver' : `given to ${n}`)}
      />
      <OptionSheet
        visible={sheet === 'status'}
        title="Set status to"
        options={PARCEL_STATUSES.map((s) => PARCEL_STATUS_LABEL[s])}
        value={null}
        onClose={() => setSheet(null)}
        onSelect={(label) => {
          const status = PARCEL_STATUSES.find((s) => PARCEL_STATUS_LABEL[s] === label)!;
          bulk({ status }, `set to ${label}`);
        }}
      />
    </OwnerScreen>
  );
}

function WeekView({ start, onPick }: { start: string; onPick: (day: string) => void }) {
  const d = useDelivery();
  const today = todayKey();
  return (
    <Card>
      <View>
        {Array.from({ length: 7 }, (_, i) => addDaysKey(start, i)).map((k, i) => {
          const list = parcelsOn(d.parcels, k);
          const inb = d.inbound.filter((x) => x.expectedOn === k && x.status !== 'cancelled');
          const done = list.filter((p) => p.status === 'delivered').length;
          const failed = list.filter((p) => p.status === 'failed').length;
          return (
            <ListRow
              key={k}
              first={i === 0}
              icon={DlIcons.calendar}
              title={`${shortDay(k)}${k === today ? ' (today)' : ''}`}
              detail={`${list.length} parcels · ${done} delivered${failed ? ` · ${failed} failed` : ''}${inb.length ? ` · ${inb.reduce((s, x) => s + x.parcelCount, 0)} coming in` : ''}`}
              right={failed ? <Tag text={`${failed} failed`} tone="danger" /> : undefined}
              onPress={() => onPick(k)}
            />
          );
        })}
      </View>
    </Card>
  );
}

function MonthView({ month, onPick }: { month: string; onPick: (day: string) => void }) {
  const d = useDelivery();
  const today = todayKey();
  const first = `${month}-01`;
  const start = weekStartKey(first);
  const days = Array.from({ length: 42 }, (_, i) => addDaysKey(start, i));
  return (
    <Card>
      <View style={styles.grid}>
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x, i) => (
          <Text key={i} style={styles.head}>
            {x}
          </Text>
        ))}
        {days.map((k) => {
          const inMonth = k.startsWith(month);
          const list = inMonth ? parcelsOn(d.parcels, k) : [];
          const failed = list.filter((p) => p.status === 'failed').length;
          const inb = inMonth && d.inbound.some((x) => x.expectedOn === k && x.status === 'expected');
          return (
            <Pressable key={k} onPress={() => onPick(k)} accessibilityRole="button" accessibilityLabel={`${shortDay(k)}: ${list.length} parcels`} style={[styles.cell, k === today && styles.cellToday, !inMonth && styles.cellOut]}>
              <Text style={[styles.cellDay, !inMonth && styles.cellDayOut]}>{Number(k.slice(8))}</Text>
              {list.length ? <Text style={styles.cellCount}>{list.length}</Text> : null}
              <View style={styles.dots}>
                {failed ? <View style={[styles.dot, { backgroundColor: C.danger }]} /> : null}
                {inb ? <View style={[styles.dot, { backgroundColor: C.accent }]} /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
      <Text style={st.small}>Number = parcels. Red dot = failed parcels. Blue dot = a delivery expected at the depot.</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  nav: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  navBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  navText: { color: C.text, fontSize: 22, fontWeight: '700' },
  navTitle: { color: C.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  navToday: { color: C.accent, fontSize: 12, fontWeight: '600', textAlign: 'center' },
  selectAll: { paddingVertical: Spacing.two },
  parcel: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, paddingVertical: Spacing.two + 2 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: C.inputBorder, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: C.accent, borderColor: C.accent },
  tick: { color: C.onAccent, fontSize: 14, fontWeight: '800' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  head: { width: `${100 / 7}%`, textAlign: 'center', color: C.textSecondary, fontSize: 12, fontWeight: '700', paddingBottom: 4 },
  cell: { width: `${100 / 7}%`, minHeight: 56, padding: 4, borderRadius: Radius.small, alignItems: 'center' },
  cellToday: { backgroundColor: C.accentSoft },
  cellOut: { opacity: 0.4 },
  cellDay: { color: C.text, fontSize: 13, fontWeight: '600' },
  cellDayOut: { color: C.textMuted },
  cellCount: { color: C.accent, fontSize: 12, fontWeight: '800' },
  dots: { flexDirection: 'row', gap: 3, marginTop: 2 },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
