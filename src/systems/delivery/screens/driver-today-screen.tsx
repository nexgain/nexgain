// NexGain Delivery & Logistics, driver: Today (/delivery/home, the first tab).
//   Pay agreement: a new one waiting is shown first (Accept / Decline). They
//     can't clock in until they've accepted one.
//   Clock in / out: a running timer (breaks don't count), Start / End break.
//     Clocking in records where they are (if allowed) and opens the pre-start
//     van check. While clocked in, the owner's live map gets their position.
//   Stats, a big Scan button, the next stop (Navigate / Delivered with proof /
//     Couldn't deliver with a reason and photo / text the customer), coming up,
//     and end-of-day returns.
import { useEffect, useState } from 'react';
import { router, type Href } from 'expo-router';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { OptionSheet, TextField } from '@/components/owner/form';
import { Button, Card, Icon, OwnerScreen } from '@/components/owner/ui';
import { InboxButton } from '@/components/messages/parts';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { todayKey } from '@/data/business-time';
import { useCurrentEmployee } from '@/data/current-employee';
import { employeeNotifications, useNotifications } from '@/data/notifications';

import { DlIcons, dlStyles as st, ListRow, Message, Progress, Tile, Tiles } from '../components/dl-ui';
import { clockIn, clockOut, endBreak, markSmsSent, respondAgreement, startBreak, useDelivery } from '../data/delivery';
import { getHere, useShiftTracking } from '../data/location';
import { agreementLines, currentAgreement, waitingAgreement } from '../data/pay-logic';
import { currentBreak, hoursText, timerText, workedMinutes } from '../data/shift-logic';
import { myStops, remainingStops } from '../data/stats';
import type { Parcel } from '../data/types';

/** Opens the phone's maps app with directions to an address. */
export function navigateTo(p: Pick<Parcel, 'address' | 'suburb' | 'postcode' | 'lat' | 'lng'>) {
  const place = [p.address, p.suburb, p.postcode].filter(Boolean).join(', ');
  const dest = p.lat !== null && p.lng !== null ? `${p.lat},${p.lng}` : place;
  const url = Platform.OS === 'ios' ? `http://maps.apple.com/?daddr=${encodeURIComponent(dest)}` : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
  Linking.openURL(url).catch(() => {});
}

/** Opens a text message to the customer, ready to send. */
export function textCustomer(p: Pick<Parcel, 'id' | 'recipientName' | 'recipientPhone' | 'senderName'>, driver: string, business: string) {
  const first = p.recipientName.split(/\s+/)[0] || 'there';
  const body = `Hi ${first}, it’s ${driver} from ${business}. Your ${p.senderName ? `${p.senderName} ` : ''}parcel is on its way, I’ll be there in about 10 minutes.`;
  const sep = Platform.OS === 'ios' ? '&' : '?';
  Linking.openURL(`sms:${p.recipientPhone.replace(/[^\d+]/g, '')}${sep}body=${encodeURIComponent(body)}`)
    .then(() => markSmsSent([p.id]))
    .catch(() => {});
}

function useNow(ms: number) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function DriverTodayScreen() {
  const d = useDelivery();
  const me = useCurrentEmployee();
  const business = useBusiness();
  const now = useNow(1000);
  const unread = employeeNotifications(useNotifications(), me?.id ?? null).filter((n) => !n.read).length;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [vanSheet, setVanSheet] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');

  const myId = me?.id ?? '';
  const driver = d.drivers.find((x) => x.employeeId === myId) ?? null;
  const shift = d.shifts.find((s) => s.employeeId === myId && !s.endedAt) ?? null;
  useShiftTracking(shift?.id ?? null);
  const [vanId, setVanId] = useState<string | null>(null);
  const chosenVan = vanId ?? driver?.vanId ?? null;
  const waiting = waitingAgreement(d.agreements, myId);
  const agreed = currentAgreement(d.agreements, myId);
  const today = todayKey(now);
  const stops = myStops(d, myId, today);
  const left = remainingStops(stops);
  const next = left[0] ?? null;
  const delivered = stops.filter((p) => p.status === 'delivered').length;
  const failed = stops.filter((p) => p.status === 'failed').length;
  const onBreak = shift ? currentBreak(shift) : null;
  const worked = shift ? workedMinutes(shift, now) : 0;
  const todaysDone = d.shifts.filter((s) => s.employeeId === myId && s.endedAt && s.startedAt.slice(0, 10) === now.toISOString().slice(0, 10));
  const name = me ? `${me.firstName}`.trim() : '';
  const greeting = now.getHours() < 12 ? 'Good morning' : now.getHours() < 17 ? 'Good afternoon' : 'Good evening';
  const vanName = (id: string | null) => d.vans.find((v) => v.id === id)?.name ?? 'No van';

  async function doClockIn() {
    setBusy(true);
    setError(null);
    const here = await getHere();
    const res = await clockIn(chosenVan, here);
    setBusy(false);
    if (res.error) return setError(res.error);
    // The pre-start van check comes next.
    router.push({ pathname: '/delivery/van-check', params: { shift: res.id ?? '', van: chosenVan ?? '' } } as Href);
  }

  async function doClockOut() {
    if (!shift) return;
    setConfirmOut(false);
    setBusy(true);
    const here = await getHere();
    const err = await clockOut(shift.id, here);
    setBusy(false);
    if (err) setError(err);
  }

  async function answer(accept: boolean) {
    if (!waiting) return;
    setBusy(true);
    const err = await respondAgreement(waiting.id, accept, reason);
    setBusy(false);
    setDeclining(false);
    if (err) setError(err);
  }

  return (
    <OwnerScreen>
      <View style={styles.top}>
        <View style={st.flex}>
          <Text style={styles.hello}>
            {greeting}
            {name ? `, ${name}` : ''}
          </Text>
          <Text style={st.muted}>{now.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
        </View>
        <InboxButton />
        <Pressable onPress={() => router.push('/delivery/notifications' as Href)} accessibilityRole="button" accessibilityLabel={unread ? `Notifications, ${unread} new` : 'Notifications'} style={styles.bell}>
          <Icon name={DlIcons.bell} color={C.text} size={18} />
          {unread ? <View style={styles.dot} /> : null}
        </Pressable>
      </View>
      <Message text={error} />

      {waiting ? (
        <Card title="Your pay agreement" icon={DlIcons.money}>
          <Text style={st.muted}>{business?.businessName ?? 'Your employer'} has sent you a pay agreement. Read it, then accept it to start work.</Text>
          {agreementLines(waiting).map((l) => (
            <Text key={l} style={st.body}>
              • {l}
            </Text>
          ))}
          {waiting.notes ? <Text style={st.body}>• {waiting.notes}</Text> : null}
          {declining ? (
            <>
              <TextField value={reason} onChangeText={setReason} placeholder="Why? (sent to your employer)" multiline maxLength={500} accessibilityLabel="Reason for declining" />
              <View style={st.buttons}>
                <View style={st.flex}>
                  <Button fill label="Back" variant="secondary" onPress={() => setDeclining(false)} />
                </View>
                <View style={st.flex}>
                  <Button fill label="Send" onPress={() => answer(false)} disabled={busy} />
                </View>
              </View>
            </>
          ) : (
            <View style={st.buttons}>
              <View style={st.flex}>
                <Button fill label="Decline" variant="secondary" onPress={() => setDeclining(true)} disabled={busy} />
              </View>
              <View style={st.flex}>
                <Button fill label={busy ? 'Saving…' : 'Accept'} icon={DlIcons.check} onPress={() => answer(true)} disabled={busy} />
              </View>
            </View>
          )}
        </Card>
      ) : null}

      {/* Clock in / out */}
      <View style={[styles.clock, shift && (onBreak ? styles.clockBreak : styles.clockOn)]}>
        {shift ? (
          <>
            <Text style={styles.clockLabel}>{onBreak ? 'On a break' : 'Clocked in'} · {vanName(shift.vanId)}</Text>
            <Text style={styles.timer} accessibilityLabel={`Worked ${hoursText(worked)}`}>
              {timerText({ seconds: workedMinutesSeconds(shift, now) })}
            </Text>
            <Text style={styles.clockSub}>Since {new Date(shift.startedAt).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })} · breaks don’t count</Text>
            <View style={st.buttons}>
              <View style={st.flex}>
                <Button fill variant="secondary" label={onBreak ? 'End break' : 'Start break'} icon={onBreak ? DlIcons.play : DlIcons.pause} onPress={() => (onBreak ? endBreak(shift.id) : startBreak(shift.id)).then((e) => e && setError(e))} disabled={busy} />
              </View>
              <View style={st.flex}>
                <Button fill label="Clock out" onPress={() => setConfirmOut(true)} disabled={busy} />
              </View>
            </View>
          </>
        ) : (
          <>
            <Text style={styles.clockLabelOff}>Not clocked in</Text>
            {todaysDone.length ? <Text style={st.muted}>Worked today: {hoursText(todaysDone.reduce((s, x) => s + workedMinutes(x), 0))}</Text> : null}
            <ListRow first icon={DlIcons.truck} title={vanName(chosenVan)} detail="The van you’re driving today (tap to change)." onPress={() => setVanSheet(true)} />
            {!agreed ? (
              <Text style={[st.body, st.warn]}>{waiting ? 'Accept your pay agreement above to clock in.' : 'Your employer hasn’t sent your pay agreement yet. You can clock in once you’ve accepted it.'}</Text>
            ) : null}
            <Button label={busy ? 'Clocking in…' : 'Clock in'} icon={DlIcons.clock} onPress={doClockIn} disabled={busy || !agreed} />
          </>
        )}
      </View>
      <OptionSheet
        visible={vanSheet}
        title="Which van are you driving?"
        options={['No van', ...d.vans.filter((v) => v.active).map((v) => v.name)]}
        value={vanName(chosenVan)}
        onClose={() => setVanSheet(false)}
        onSelect={(label) => setVanId(d.vans.find((v) => v.name === label)?.id ?? null)}
      />

      <Tiles columns={4}>
        <Tile label="Delivered" value={String(delivered)} tone="ok" />
        <Tile label="To go" value={String(left.reduce((s, g) => s + g.length, 0))} />
        <Tile label="Failed" value={String(failed)} tone={failed ? 'danger' : undefined} />
        <Tile label="Hours" value={hoursText(worked + todaysDone.reduce((s, x) => s + workedMinutes(x), 0))} />
      </Tiles>
      {stops.length ? <Progress value={((delivered + failed) / stops.length) * 100} /> : null}

      <Pressable onPress={() => router.push('/delivery/scan' as Href)} accessibilityRole="button" accessibilityLabel="Scan parcels" style={({ pressed }) => [styles.scan, pressed && st.pressed]}>
        <Icon name={DlIcons.scan} color={C.onAccent} size={26} />
        <Text style={styles.scanText}>Scan parcels</Text>
      </Pressable>

      {next ? (
        <Card title="Next stop" icon={DlIcons.pin}>
          <Text style={st.big}>{next[0].address || next[0].barcode}</Text>
          <Text style={st.muted}>
            {[next[0].suburb, next[0].postcode].filter(Boolean).join(' ')} · {next[0].recipientName || 'No name'} · {next.length} parcel{next.length === 1 ? '' : 's'}
          </Text>
          {next.some((p) => p.notes) ? <Text style={[st.body, st.warn]}>{next.map((p) => p.notes).filter(Boolean).join(' · ')}</Text> : null}
          <View style={st.buttons}>
            <View style={st.flex}>
              <Button fill variant="secondary" label="Navigate" icon={DlIcons.nav} onPress={() => navigateTo(next[0])} />
            </View>
            {next[0].recipientPhone ? (
              <View style={st.flex}>
                <Button fill variant="secondary" label={next[0].smsSentAt ? 'Texted ✓' : 'Text customer'} icon={DlIcons.sms} onPress={() => textCustomer(next[0], name || 'your driver', business?.businessName ?? 'NexGain')} />
              </View>
            ) : null}
          </View>
          <View style={st.buttons}>
            <View style={st.flex}>
              <Button fill label="Delivered" icon={DlIcons.check} onPress={() => router.push({ pathname: '/delivery/stop/[id]', params: { id: next[0].id, action: 'delivered' } } as Href)} />
            </View>
            <View style={st.flex}>
              <Button fill variant="secondary" label="Couldn’t deliver" icon={DlIcons.cross} onPress={() => router.push({ pathname: '/delivery/stop/[id]', params: { id: next[0].id, action: 'failed' } } as Href)} />
            </View>
          </View>
        </Card>
      ) : stops.length ? (
        <Card title="All done" icon={DlIcons.check}>
          <Text style={st.body}>No more stops. Bring back anything you couldn’t deliver and do your end of day.</Text>
        </Card>
      ) : (
        <Card title="No parcels yet" icon={DlIcons.box}>
          <Text style={st.body}>Scan your parcels as you load the van and they’ll appear here in order.</Text>
        </Card>
      )}

      {left.length > 1 ? (
        <Card title="Coming up" icon={DlIcons.route}>
          <View>
            {left.slice(1, 6).map((g, i) => (
              <ListRow
                key={g[0].id}
                first={i === 0}
                title={`${i + 2}. ${g[0].address || g[0].barcode}`}
                detail={`${g[0].suburb} · ${g[0].recipientName || 'No name'} · ${g.length} parcel${g.length === 1 ? '' : 's'}`}
                onPress={() => router.push({ pathname: '/delivery/stop/[id]', params: { id: g[0].id } } as Href)}
              />
            ))}
          </View>
          {left.length > 6 ? <Text style={st.small}>…and {left.length - 6} more stops.</Text> : null}
          <Pressable onPress={() => router.push('/delivery/scan' as Href)} accessibilityRole="button" hitSlop={8}>
            <Text style={st.link}>Re-plan my route (shortest order from here)</Text>
          </Pressable>
        </Card>
      ) : null}

      <Card title="End of day" icon={DlIcons.box}>
        <Text style={st.muted}>
          {failed ? `${failed} parcel${failed === 1 ? '' : 's'} to bring back. ` : ''}Scan returns at the depot, add notes, then clock out.
        </Text>
        <Button label="End of day & returns" variant="secondary" onPress={() => router.push('/delivery/driver-eod' as Href)} />
      </Card>

      <ConfirmDialog
        visible={confirmOut}
        destructive={false}
        message={left.length ? `You still have ${left.reduce((s, g) => s + g.length, 0)} parcels on board. Clock out anyway? (Do your end of day first to return them.)` : 'Clock out now?'}
        confirmLabel="Clock out"
        onCancel={() => setConfirmOut(false)}
        onConfirm={doClockOut}
      />
    </OwnerScreen>
  );
}

/** Seconds worked (for the running timer). */
function workedMinutesSeconds(shift: Parameters<typeof workedMinutes>[0], now: Date) {
  const end = now.getTime();
  let breaks = 0;
  for (const b of shift.breaks) {
    const s = Date.parse(b.start);
    const e = b.end ? Date.parse(b.end) : end;
    if (e > s) breaks += e - s;
  }
  return Math.max(0, (end - Date.parse(shift.startedAt) - breaks) / 1000);
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  hello: { color: C.text, fontSize: 24, fontWeight: '800' },
  bell: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: 10, right: 11, width: 9, height: 9, borderRadius: 5, backgroundColor: C.danger },
  clock: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, padding: Spacing.three, gap: Spacing.two },
  clockOn: { backgroundColor: C.successSoft, borderColor: C.successBorder },
  clockBreak: { backgroundColor: C.warningSoft, borderColor: C.warningBorder },
  clockLabel: { color: C.text, fontSize: 14, fontWeight: '700' },
  clockLabelOff: { color: C.text, fontSize: 18, fontWeight: '800' },
  timer: { color: C.text, fontSize: 44, fontWeight: '800', fontVariant: ['tabular-nums'] },
  clockSub: { color: C.textSecondary, fontSize: 13 },
  scan: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.two, minHeight: 64, borderRadius: Radius.large, backgroundColor: C.accent },
  scanText: { color: C.onAccent, fontSize: 18, fontWeight: '800' },
});
