// NexGain Delivery & Logistics, owner: the operations pages under More.
//   RoutesScreen     (/delivery/routes)      a driver's stops for a day; Auto-sort
//                    (nearest next from the depot, or by postcode and street),
//                    move stops up / down, save. "Find map positions" looks the
//                    addresses up with the phone's maps so Auto-sort is smarter.
//   LiveMapScreen    (/delivery/live-map)    where each driver on shift is (their
//                    last GPS point), the depot and their stops still to go.
//   EndOfDayScreen   (/delivery/end-of-day)  every run today: delivered, failed,
//                    returned, still out, drivers' notes, who hasn't finished.
//   IncidentsScreen  (/delivery/incidents)   damage, accidents, injuries; close them.
//   ReportsScreen    (/delivery/reports)     revenue, costs and profit for a
//                    period; per driver and per client.
//   SettingsScreen   (/delivery/settings)    depot, usual pay, the pre-start
//                    checklist, the missed clock-out limit, sample data.
import { useEffect, useState } from 'react';
import * as Location from 'expo-location';
import { Image } from 'expo-image';
import { router, type Href } from 'expo-router';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Line, Text as SvgText } from 'react-native-svg';

import { DateField, FormField, OptionSheet, SwitchRow, TextField } from '@/components/owner/form';
import { Button, Card, EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { SeriesColors } from '@/components/owner/charts';
import { Colors as C, Radius } from '@/constants/theme';
import { addDaysKey, localParts, todayKey } from '@/data/business-time';

import { Choice, DlIcons, dlStyles as st, ListRow, Message, PercentSlider, Pills, SampleBanner, Section, StatusTag, Tag, Tile, Tiles } from '../components/dl-ui';
import { closeIncident, photoUrl, saveSettings, saveStopOrder, updateParcels, useDelivery } from '../data/delivery';
import { dayKey, fromDayKey, money, numOrNull, shortDay } from '../data/numbers';
import { currentAgreement, perDrop } from '../data/pay-logic';
import { routeKm, sortStops } from '../data/route-logic';
import { hoursText, weekStartKey, workedMinutes } from '../data/shift-logic';
import { dayStats, myStops, remainingStops } from '../data/stats';
import { INCIDENT_KIND_LABEL, type Incident, type Parcel, type PaidBy } from '../data/types';

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export function RoutesScreen() {
  const d = useDelivery();
  const [day, setDay] = useState(todayKey());
  const [driver, setDriver] = useState<string | null>(d.drivers[0]?.employeeId ?? null);
  const [order, setOrder] = useState<Parcel[] | null>(null);
  const [sheet, setSheet] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' | 'info' } | null>(null);
  const [busy, setBusy] = useState(false);
  const who = driver ?? d.drivers[0]?.employeeId ?? null;
  const stops = who ? myStops(d, who, day) : [];
  const list = order ?? stops;
  const depot = d.settings.depotLat !== null && d.settings.depotLng !== null ? { lat: d.settings.depotLat, lng: d.settings.depotLng } : null;
  const km = routeKm(list, depot);
  const located = stops.filter((p) => p.lat !== null).length;
  const move = (i: number, by: number) => {
    const next = [...list];
    const [x] = next.splice(i, 1);
    next.splice(Math.max(0, Math.min(next.length, i + by)), 0, x);
    setOrder(next);
  };

  async function locate() {
    setBusy(true);
    setMessage({ text: 'Looking up addresses…', tone: 'info' });
    let found = 0;
    for (const p of stops.filter((x) => x.lat === null && x.address).slice(0, 60)) {
      try {
        const res = await Location.geocodeAsync([p.address, p.suburb, p.postcode, 'Australia'].filter(Boolean).join(', '));
        if (res[0]) {
          await updateParcels([p.id], { lat: res[0].latitude, lng: res[0].longitude });
          found++;
        }
      } catch {
        // The phone's maps couldn't find it (or this phone can't look addresses up): keep going.
      }
    }
    setBusy(false);
    setMessage({ text: found ? `Found ${found} address${found === 1 ? '' : 'es'} on the map. Tap Auto-sort.` : Platform.OS === 'web' ? 'Address look-up works in the phone app, not the web.' : 'Couldn’t find those addresses on the map.', tone: found ? 'ok' : 'info' });
  }

  return (
    <OwnerScreen>
      <PageHeader title="Routes" subtitle="Put each driver’s stops in order." onBack={() => goBack('/delivery/menu' as Href)} />
      {d.sample ? <SampleBanner /> : null}
      <Message text={message?.text ?? null} tone={message?.tone} />
      <Card>
        <DateField label="Day" value={fromDayKey(day)} onChange={(x) => (setDay(dayKey(x)), setOrder(null))} />
        <ListRow first icon={DlIcons.person} title={d.drivers.find((x) => x.employeeId === who)?.name ?? 'Choose a driver'} detail={`${remainingStops(stops).length} stops to go · ${stops.length} parcels${km !== null ? ` · about ${km} km straight-line` : ''}`} onPress={() => setSheet(true)} />
        <View style={st.buttons}>
          <View style={st.flex}>
            <Button fill label="Auto-sort" icon={DlIcons.route} onPress={() => setOrder(sortStops(list, depot).map((p) => p as Parcel))} disabled={list.length < 2} />
          </View>
          <View style={st.flex}>
            <Button fill variant="secondary" label={busy ? 'Looking up…' : `Map positions (${located}/${stops.length})`} onPress={locate} disabled={busy || d.sample || located === stops.length} />
          </View>
        </View>
        {!depot ? <Text style={st.small}>Add your depot’s position in Settings so Auto-sort starts from there.</Text> : null}
      </Card>
      <Card>
        {list.length === 0 ? (
          <EmptyState icon={DlIcons.route} message="No parcels for this driver on this day." />
        ) : (
          <View>
            {list.map((p, i) => (
              <View key={p.id} style={[styles.stop, i > 0 && st.divider]}>
                <Text style={styles.num}>{i + 1}</Text>
                <View style={st.flex}>
                  <Text style={st.title} numberOfLines={1}>
                    {p.address || p.barcode}
                  </Text>
                  <Text style={st.muted} numberOfLines={1}>
                    {[p.suburb, p.postcode, p.recipientName].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <StatusTag status={p.status} />
                <Pressable onPress={() => move(i, -1)} disabled={i === 0} accessibilityRole="button" accessibilityLabel="Move up" hitSlop={6} style={styles.arrow}>
                  <Text style={styles.arrowText}>↑</Text>
                </Pressable>
                <Pressable onPress={() => move(i, 1)} disabled={i === list.length - 1} accessibilityRole="button" accessibilityLabel="Move down" hitSlop={6} style={styles.arrow}>
                  <Text style={styles.arrowText}>↓</Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}
      </Card>
      {order ? (
        <Button
          label="Save this order"
          disabled={d.sample}
          onPress={async () => {
            const err = await saveStopOrder(order.map((p, i) => ({ id: p.id, stopOrder: i + 1 })));
            setMessage(err ? { text: err, tone: 'error' } : { text: 'Saved. The driver’s Today screen follows this order.', tone: 'ok' });
            if (!err) setOrder(null);
          }}
        />
      ) : null}
      <OptionSheet visible={sheet} title="Which driver?" options={d.drivers.map((x) => x.name)} value={null} onClose={() => setSheet(false)} onSelect={(n) => (setDriver(d.drivers.find((x) => x.name === n)?.employeeId ?? null), setOrder(null))} />
    </OwnerScreen>
  );
}

// ---------------------------------------------------------------------------
// Live map
// ---------------------------------------------------------------------------

const MAP_H = 320;

export function LiveMapScreen() {
  const d = useDelivery();
  const today = todayKey();
  const [width, setWidth] = useState(0);
  const [nowMs] = useState(() => Date.now());
  const onShift = d.shifts.filter((s) => !s.endedAt);
  const points = onShift.map((s) => ({ shift: s, loc: d.locations.find((l) => l.employeeId === s.employeeId) ?? null, name: d.drivers.find((x) => x.employeeId === s.employeeId)?.name ?? 'Driver' }));
  const located = points.filter((p) => p.loc);
  const stops = onShift.flatMap((s) => remainingStops(myStops(d, s.employeeId, today)).map((g) => ({ ...g[0], who: s.employeeId })));
  const all = [
    ...located.map((p) => ({ lat: p.loc!.lat, lng: p.loc!.lng })),
    ...stops.filter((p) => p.lat !== null).map((p) => ({ lat: p.lat!, lng: p.lng! })),
    ...(d.settings.depotLat !== null && d.settings.depotLng !== null ? [{ lat: d.settings.depotLat, lng: d.settings.depotLng }] : []),
  ];
  const lats = all.map((p) => p.lat);
  const lngs = all.map((p) => p.lng);
  const pad = 0.01;
  const box = all.length ? { minLat: Math.min(...lats) - pad, maxLat: Math.max(...lats) + pad, minLng: Math.min(...lngs) - pad, maxLng: Math.max(...lngs) + pad } : null;
  const xy = (lat: number, lng: number) => (box ? { x: 16 + ((lng - box.minLng) / (box.maxLng - box.minLng)) * (width - 32), y: 16 + ((box.maxLat - lat) / (box.maxLat - box.minLat)) * (MAP_H - 32) } : { x: 0, y: 0 });
  const colour = (id: string) => SeriesColors[Math.max(0, onShift.findIndex((s) => s.employeeId === id)) % SeriesColors.length];
  const openMaps = (lat: number, lng: number, label: string) =>
    Linking.openURL(Platform.OS === 'ios' ? `http://maps.apple.com/?ll=${lat},${lng}&q=${encodeURIComponent(label)}` : `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`).catch(() => {});
  const ago = (iso: string) => Math.max(0, Math.round((nowMs - Date.parse(iso)) / 60_000));

  return (
    <OwnerScreen>
      <PageHeader title="Live map" subtitle="Drivers on shift and their stops to go." onBack={() => goBack('/delivery/dashboard' as Href)} />
      {d.sample ? <SampleBanner /> : null}
      <View style={styles.map} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} accessibilityLabel={`Map of ${located.length} drivers`}>
        {box && width > 0 ? (
          <Svg width={width} height={MAP_H}>
            {[0.25, 0.5, 0.75].map((f) => (
              <Line key={`h${f}`} x1={0} x2={width} y1={MAP_H * f} y2={MAP_H * f} stroke={C.border} strokeWidth={1} />
            ))}
            {[0.25, 0.5, 0.75].map((f) => (
              <Line key={`v${f}`} y1={0} y2={MAP_H} x1={width * f} x2={width * f} stroke={C.border} strokeWidth={1} />
            ))}
            {stops
              .filter((p) => p.lat !== null)
              .map((p) => {
                const { x, y } = xy(p.lat!, p.lng!);
                return <Circle key={p.id} cx={x} cy={y} r={3.5} fill={colour(p.who)} opacity={0.45} />;
              })}
            {d.settings.depotLat !== null && d.settings.depotLng !== null
              ? (() => {
                  const { x, y } = xy(d.settings.depotLat, d.settings.depotLng);
                  return (
                    <>
                      <Circle cx={x} cy={y} r={7} fill={C.text} />
                      <SvgText x={x + 10} y={y + 4} fontSize={11} fill={C.text} fontWeight="700">
                        Depot
                      </SvgText>
                    </>
                  );
                })()
              : null}
            {located.map((p) => {
              const { x, y } = xy(p.loc!.lat, p.loc!.lng);
              return (
                <G key={p.shift.id}>
                  <Circle cx={x} cy={y} r={9} fill={colour(p.shift.employeeId)} stroke="#fff" strokeWidth={2} />
                  <SvgText x={x + 12} y={y + 4} fontSize={12} fill={C.text} fontWeight="700">
                    {p.name.split(' ')[0]}
                  </SvgText>
                </G>
              );
            })}
          </Svg>
        ) : (
          <Text style={[st.muted, styles.mapEmpty]}>{onShift.length ? 'Waiting for drivers’ GPS (it updates every few minutes while their app is open).' : 'Nobody is on shift.'}</Text>
        )}
      </View>
      <Text style={st.small}>Big dots are drivers, small dots their stops to go (once Routes has found map positions). Tap a driver to open their spot in Maps.</Text>
      <Card>
        {points.length === 0 ? (
          <EmptyState icon={DlIcons.map} message="Nobody is on shift." />
        ) : (
          <View>
            {points.map((p, i) => {
              const mine = myStops(d, p.shift.employeeId, today);
              const done = mine.filter((x) => x.status === 'delivered' || x.status === 'failed').length;
              return (
                <ListRow
                  key={p.shift.id}
                  first={i === 0}
                  icon={DlIcons.truck}
                  title={`${p.name} · ${d.vans.find((v) => v.id === p.shift.vanId)?.name ?? 'No van'}`}
                  detail={`${done}/${mine.length} stops · ${p.loc ? `seen ${ago(p.loc.at)} min ago` : 'no GPS yet'}${p.shift.breaks.some((b) => !b.end) ? ' · on a break' : ''}`}
                  right={<View style={[styles.dot, { backgroundColor: colour(p.shift.employeeId) }]} />}
                  onPress={p.loc ? () => openMaps(p.loc!.lat, p.loc!.lng, p.name) : undefined}
                />
              );
            })}
          </View>
        )}
      </Card>
    </OwnerScreen>
  );
}

// ---------------------------------------------------------------------------
// End of day
// ---------------------------------------------------------------------------

export function EndOfDayScreen() {
  const d = useDelivery();
  const [day, setDay] = useState(todayKey());
  const s = dayStats(d, day);
  const drivers = d.drivers.filter((x) => myStops(d, x.employeeId, day).length || d.shifts.some((sh) => sh.employeeId === x.employeeId && localParts(sh.startedAt).date === day));
  return (
    <OwnerScreen>
      <PageHeader title="End of day" subtitle={shortDay(day)} onBack={() => goBack('/delivery/menu' as Href)} />
      {d.sample ? <SampleBanner /> : null}
      <DateField label="Day" value={fromDayKey(day)} onChange={(x) => setDay(dayKey(x))} />
      <Tiles columns={4}>
        <Tile label="Delivered" value={String(s.delivered)} tone="ok" />
        <Tile label="Failed" value={String(s.failed)} tone={s.failed ? 'danger' : undefined} />
        <Tile label="Still out" value={String(s.onBoard)} tone={s.onBoard ? 'warn' : undefined} />
        <Tile label="Profit" value={money(s.profit)} />
      </Tiles>
      {drivers.length === 0 ? (
        <Card>
          <EmptyState icon={DlIcons.box} message="No runs on this day." />
        </Card>
      ) : (
        drivers.map((x) => {
          const stops = myStops(d, x.employeeId, day);
          const run = d.runs.find((r) => r.employeeId === x.employeeId && r.runDate === day);
          const shifts = d.shifts.filter((sh) => sh.employeeId === x.employeeId && localParts(sh.startedAt).date === day);
          const out = stops.filter((p) => p.status === 'loaded' || p.status === 'out');
          const failedNotBack = stops.filter((p) => p.status === 'failed');
          const finished = !!run?.eodAt;
          return (
            <Card key={x.employeeId} title={x.name} icon={DlIcons.person} right={finished ? <Tag text="Finished" tone="success" /> : shifts.some((sh) => !sh.endedAt) ? <Tag text="Still on" tone="info" /> : <Tag text="No end of day" tone="warning" />}>
              <Text style={st.body}>
                {stops.filter((p) => p.status === 'delivered').length} delivered · {failedNotBack.length} failed · {stops.filter((p) => p.status === 'returned').length} returned · {out.length} still on board
              </Text>
              <Text style={st.muted}>Worked {hoursText(shifts.reduce((t, sh) => t + workedMinutes(sh), 0))}</Text>
              {failedNotBack.length ? <Text style={[st.body, st.warn]}>Not returned yet: {failedNotBack.map((p) => p.barcode).join(', ')}</Text> : null}
              {run?.eodNotes ? <Text style={st.body}>Note: {run.eodNotes}</Text> : null}
            </Card>
          );
        })
      )}
    </OwnerScreen>
  );
}

// ---------------------------------------------------------------------------
// Incidents
// ---------------------------------------------------------------------------

function IncidentPhotos({ paths }: { paths: string[] }) {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    Promise.all(paths.map(photoUrl)).then((list) => setUrls(list.filter((u): u is string => !!u)));
  }, [paths]);
  if (!urls.length) return null;
  return (
    <View style={st.wrap}>
      {urls.map((u) => (
        <Image key={u} source={{ uri: u }} style={styles.thumb} contentFit="cover" accessibilityLabel="Incident photo" />
      ))}
    </View>
  );
}

export function IncidentsScreen() {
  const d = useDelivery();
  const [filter, setFilter] = useState<'open' | 'closed'>('open');
  const [closing, setClosing] = useState<Incident | null>(null);
  const [resolution, setResolution] = useState('');
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const list = d.incidents.filter((i) => i.status === filter);
  return (
    <OwnerScreen>
      <PageHeader title="Incidents" subtitle="Damage, accidents, injuries and complaints." onBack={() => goBack('/delivery/menu' as Href)} right={<Button label="Report" onPress={() => router.push('/delivery/report-incident' as Href)} />} />
      {d.sample ? <SampleBanner /> : null}
      <Message text={message?.text ?? null} tone={message?.tone} />
      <Pills
        options={[
          { id: 'open', label: `Open (${d.incidents.filter((i) => i.status === 'open').length})` },
          { id: 'closed', label: 'Closed' },
        ]}
        value={filter}
        onChange={setFilter}
      />
      {list.length === 0 ? (
        <Card>
          <EmptyState icon={DlIcons.shield} message={filter === 'open' ? 'No open incidents.' : 'No closed incidents.'} />
        </Card>
      ) : (
        list.map((i) => (
          <Card key={i.id} title={INCIDENT_KIND_LABEL[i.kind]} icon={DlIcons.shield} right={<Text style={st.small}>{shortDay(localParts(i.happenedAt).date)}</Text>}>
            <Text style={st.muted}>
              {[d.drivers.find((x) => x.employeeId === i.employeeId)?.name, d.vans.find((v) => v.id === i.vanId)?.name, d.parcels.find((p) => p.id === i.parcelId)?.barcode].filter(Boolean).join(' · ') || 'Added by you'}
            </Text>
            <Text style={st.body}>{i.description}</Text>
            <IncidentPhotos paths={i.photoPaths} />
            {i.resolution ? <Text style={[st.body, st.ok]}>Outcome: {i.resolution}</Text> : null}
            {closing?.id === i.id ? (
              <>
                <TextField value={resolution} onChangeText={setResolution} multiline maxLength={1000} placeholder="What was done (insurance claim, refund, warning…)" accessibilityLabel="Outcome" />
                <Button
                  label="Close incident"
                  disabled={d.sample}
                  onPress={async () => {
                    const err = await closeIncident(i.id, resolution);
                    setMessage(err ? { text: err, tone: 'error' } : { text: 'Closed.', tone: 'ok' });
                    setClosing(null);
                  }}
                />
              </>
            ) : i.status === 'open' ? (
              <Button variant="secondary" label="Close it" onPress={() => (setClosing(i), setResolution(''))} />
            ) : (
              <Button variant="secondary" label="Open it again" onPress={() => closeIncident(i.id, i.resolution, true)} disabled={d.sample} />
            )}
          </Card>
        ))
      )}
    </OwnerScreen>
  );
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

type Period = 'week' | 'last_week' | 'month' | 'last_30';

export function ReportsScreen() {
  const d = useDelivery();
  const [period, setPeriod] = useState<Period>('week');
  const today = todayKey();
  const range =
    period === 'week'
      ? { start: weekStartKey(today), end: today }
      : period === 'last_week'
        ? { start: addDaysKey(weekStartKey(today), -7), end: addDaysKey(weekStartKey(today), -1) }
        : period === 'month'
          ? { start: `${today.slice(0, 8)}01`, end: today }
          : { start: addDaysKey(today, -29), end: today };
  const days: string[] = [];
  for (let k = range.start; k <= range.end; k = addDaysKey(k, 1)) days.push(k);
  const daily = days.map((k) => dayStats(d, k));
  const sum = (f: (x: (typeof daily)[number]) => number) => daily.reduce((s, x) => s + f(x), 0);
  const delivered = sum((x) => x.delivered);
  const revenue = sum((x) => x.revenue);
  const costs = sum((x) => x.costs);
  const inRange = (iso: string | null) => !!iso && localParts(iso).date >= range.start && localParts(iso).date <= range.end;

  return (
    <OwnerScreen>
      <PageHeader title="Reports" subtitle={`${shortDay(range.start)} – ${shortDay(range.end)}`} onBack={() => goBack('/delivery/menu' as Href)} />
      {d.sample ? <SampleBanner /> : null}
      <Pills
        options={[
          { id: 'week', label: 'This week' },
          { id: 'last_week', label: 'Last week' },
          { id: 'month', label: 'This month' },
          { id: 'last_30', label: 'Last 30 days' },
        ]}
        value={period}
        onChange={setPeriod}
      />
      <Tiles columns={4}>
        <Tile label="Revenue" value={money(revenue)} />
        <Tile label="Costs" value={money(costs)} />
        <Tile label="Profit" value={money(revenue - costs)} tone={revenue - costs < 0 ? 'danger' : 'ok'} />
        <Tile label="Delivered" value={String(delivered)} sub={delivered ? `${money(revenue / delivered)} in · ${money(costs / delivered)} out per drop` : undefined} />
      </Tiles>
      <Card title="Costs" icon={DlIcons.money}>
        <Text style={st.body}>Employee wages (estimate): {money(sum((x) => x.wages))}</Text>
        <Text style={st.body}>Subcontractor drops: {money(sum((x) => x.subbies))}</Text>
        <Text style={st.body}>Fuel: {money(sum((x) => x.fuel))}</Text>
        <Text style={st.body}>Tolls the business pays: {money(sum((x) => x.tolls))}</Text>
        <Text style={st.small}>Wages here are hours × rate (before super). Payroll shows the exact figures. Other spending (rent, insurance…) is on Transactions.</Text>
      </Card>
      <Section title="By driver" />
      <Card>
        <View>
          {d.drivers.map((x, i) => {
            const mine = d.parcels.filter((p) => p.employeeId === x.employeeId);
            const done = mine.filter((p) => p.status === 'delivered' && inRange(p.deliveredAt)).length;
            const fail = mine.filter((p) => (p.status === 'failed' || p.status === 'returned') && inRange(p.failedAt)).length;
            const mins = d.shifts.filter((s) => s.employeeId === x.employeeId && inRange(s.startedAt)).reduce((t, s) => t + workedMinutes(s), 0);
            const a = currentAgreement(d.agreements, x.employeeId);
            const pay = x.kind === 'employee' ? (mins / 60) * (a?.hourlyRate ?? d.settings.defaultHourlyRate) : done * perDrop(a?.ratePerDrop ?? d.settings.defaultRatePerDrop, a?.cutPercent ?? d.settings.defaultSubbieCut);
            return (
              <ListRow
                key={x.employeeId}
                first={i === 0}
                icon={x.kind === 'employee' ? DlIcons.person : DlIcons.truck}
                title={x.name}
                detail={`${done} delivered · ${fail} failed${done + fail ? ` (${Math.round((fail / (done + fail)) * 100)}%)` : ''} · ${hoursText(mins)} · ${money(pay)} pay${mins && done ? ` · ${(done / (mins / 60)).toFixed(1)} drops/hour` : ''}`}
                onPress={() => router.push(`/delivery/driver/${x.employeeId}` as Href)}
              />
            );
          })}
        </View>
      </Card>
      <Section title="By client" />
      <Card>
        {d.clients.length === 0 ? (
          <Text style={st.muted}>Add clients and their rates (More › Clients & rates) to see revenue by client.</Text>
        ) : (
          <View>
            {d.clients.map((c, i) => {
              const done = d.parcels.filter((p) => p.clientId === c.id && p.status === 'delivered' && inRange(p.deliveredAt)).length;
              const fail = d.parcels.filter((p) => p.clientId === c.id && (p.status === 'failed' || p.status === 'returned') && inRange(p.failedAt)).length;
              return <ListRow key={c.id} first={i === 0} icon={DlIcons.doc} title={c.name} detail={`${done} delivered · ${fail} failed · ${money(done * c.ratePerDrop + fail * c.ratePerFailed)} revenue`} />;
            })}
          </View>
        )}
      </Card>
    </OwnerScreen>
  );
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export function DeliverySettingsScreen() {
  const d = useDelivery();
  const s = d.settings;
  const [depot, setDepot] = useState(s.depotAddress);
  const [hourly, setHourly] = useState(String(s.defaultHourlyRate));
  const [drop, setDrop] = useState(String(s.defaultRatePerDrop));
  const [cut, setCut] = useState(s.defaultSubbieCut);
  const [fuel, setFuel] = useState<PaidBy>(s.defaultFuelPaidBy);
  const [checklist, setChecklist] = useState(s.checklist.join('\n'));
  const [maxHours, setMaxHours] = useState(String(s.maxShiftHours));
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' | 'info' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  // Fill the form once the data has loaded (once only).
  if (!(ready || !d.loaded || d.sample)) {
    setDepot(s.depotAddress);
    setHourly(String(s.defaultHourlyRate));
    setDrop(String(s.defaultRatePerDrop));
    setCut(s.defaultSubbieCut);
    setFuel(s.defaultFuelPaidBy);
    setChecklist(s.checklist.join('\n'));
    setMaxHours(String(s.maxShiftHours));
    setReady(true);
  }

  async function save() {
    setBusy(true);
    let lat = s.depotLat;
    let lng = s.depotLng;
    if (depot.trim() && depot.trim() !== s.depotAddress) {
      try {
        const res = await Location.geocodeAsync(depot);
        if (res[0]) {
          lat = res[0].latitude;
          lng = res[0].longitude;
        }
      } catch {
        // No look-up on this device: the address is still saved.
      }
    }
    const err = await saveSettings({
      depotAddress: depot,
      depotLat: lat,
      depotLng: lng,
      defaultHourlyRate: numOrNull(hourly) ?? s.defaultHourlyRate,
      defaultRatePerDrop: numOrNull(drop) ?? s.defaultRatePerDrop,
      defaultSubbieCut: cut,
      defaultFuelPaidBy: fuel,
      checklist: checklist.split('\n'),
      maxShiftHours: Math.min(24, Math.max(4, numOrNull(maxHours) ?? 12)),
    });
    setBusy(false);
    setMessage(err ? { text: err, tone: 'error' } : { text: 'Settings saved.', tone: 'ok' });
  }

  return (
    <OwnerScreen>
      <PageHeader title="Delivery settings" onBack={() => goBack('/delivery/menu' as Href)} />
      <Message text={message?.text ?? null} tone={message?.tone} />
      {d.sample ? (
        <Card>
          <SwitchRow label="Show sample data" hint="Until you add your first van, driver or parcel, screens show made-up examples." value onChange={async () => setMessage((await saveSettings({ showSample: false })) ? { text: 'Couldn’t save.', tone: 'error' } : { text: 'Sample data hidden.', tone: 'ok' })} />
        </Card>
      ) : null}
      <Card title="Depot">
        <TextField value={depot} onChangeText={setDepot} placeholder="e.g. 4 Freight Rd, Eagle Farm QLD" maxLength={200} accessibilityLabel="Depot address" />
        <Text style={st.small}>{s.depotLat !== null ? 'On the map ✓ (Routes start here).' : 'Saving looks it up on the map, so Routes can start from the depot.'}</Text>
      </Card>
      <Card title="Usual pay (new pay agreements start from these)">
        <FormField label="Employee hourly rate ($)">
          <TextField value={hourly} onChangeText={setHourly} keyboardType="decimal-pad" accessibilityLabel="Hourly rate" />
        </FormField>
        <FormField label="Subcontractor rate per drop ($)">
          <TextField value={drop} onChangeText={setDrop} keyboardType="decimal-pad" accessibilityLabel="Rate per drop" />
        </FormField>
        <FormField label={`Subcontractor cut: ${cut}%`}>
          <PercentSlider value={cut} onChange={setCut} label="Subcontractor cut" />
        </FormField>
        <FormField label="Who usually pays for fuel">
          <Choice
            label="Fuel"
            options={[
              { id: 'business', label: 'The business' },
              { id: 'driver', label: 'The driver' },
            ]}
            value={fuel}
            onChange={setFuel}
          />
        </FormField>
      </Card>
      <Card title="Pre-start van check">
        <Text style={st.muted}>One item per line. Drivers tick each one OK or Problem when they clock in.</Text>
        <TextField value={checklist} onChangeText={setChecklist} multiline accessibilityLabel="Checklist items" />
      </Card>
      <Card title="Timesheets">
        <FormField label="Flag a missed clock-out after (hours)">
          <TextField value={maxHours} onChangeText={setMaxHours} keyboardType="number-pad" accessibilityLabel="Missed clock-out hours" />
        </FormField>
      </Card>
      <Button label={busy ? 'Saving…' : 'Save settings'} onPress={save} disabled={busy || d.sample} />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  stop: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  num: { width: 26, color: C.accent, fontSize: 15, fontWeight: '800', textAlign: 'center' },
  arrow: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center' },
  arrowText: { color: C.text, fontSize: 16, fontWeight: '700' },
  map: { height: MAP_H, borderRadius: Radius.large, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, overflow: 'hidden', justifyContent: 'center' },
  mapEmpty: { textAlign: 'center', padding: 16 },
  dot: { width: 14, height: 14, borderRadius: 7 },
  thumb: { width: 96, height: 96, borderRadius: Radius.medium },
});
