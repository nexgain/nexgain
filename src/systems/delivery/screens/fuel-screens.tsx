// NexGain Delivery & Logistics: fuel.
//   FuelAddScreen (/delivery/fuel-add, owner and drivers): a fill-up. Take a
//     photo of the docket and the AI fills in the station, litres and total
//     (checked before saving), or type it in.
//   FuelCardAddScreen (/delivery/fuel-card-add, owner and drivers): add a card.
//     The number goes once to the database, which encrypts it; only the last 4
//     digits are ever shown. Owners set daily / weekly limits.
//   FuelScreen (/delivery/fuel, owner): this week's spend, fill-ups, cards and
//     alerts; import a fuel card statement (CSV).
import { useState } from 'react';
import { router, Stack, type Href } from 'expo-router';
import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { DateField, FormField, OptionSheet, TextField, TimeField } from '@/components/owner/form';
import { Button, Card, EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Radius } from '@/constants/theme';
import { addDaysKey, localParts, toTimestamp, todayKey } from '@/data/business-time';
import { useCurrentEmployee } from '@/data/current-employee';

import { Choice, DlIcons, dlStyles as st, ListRow, Message, Pills, SampleBanner, Section, Tag, Tile, Tiles } from '../components/dl-ui';
import { takePhoto, type Photo } from '../components/photo';
import { fuelAlerts } from '../data/alerts';
import { parseFuelCsv } from '../data/csv';
import { addFuelCard, addFuelFills, deleteFuelCard, readFuelReceipt, updateFuelCard, uploadPhoto, useDelivery } from '../data/delivery';
import { dayKey, fromDayKey, money, numOrNull, shortDay } from '../data/numbers';
import { weekStartKey } from '../data/shift-logic';
import { pickCsvText } from './manifest-screens';

export function FuelAddScreen() {
  const d = useDelivery();
  const me = useCurrentEmployee();
  const myShift = d.shifts.find((s) => s.employeeId === me?.id && !s.endedAt) ?? null;
  const cards = d.fuelCards.filter((c) => c.active && (!me || c.employeeId === me.id || !c.employeeId));
  const now = localParts(new Date().toISOString());
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [day, setDay] = useState(now.date);
  const [time, setTime] = useState(now.time);
  const [litres, setLitres] = useState('');
  const [amount, setAmount] = useState('');
  const [station, setStation] = useState('');
  const [fuelType, setFuelType] = useState('Diesel');
  const [odo, setOdo] = useState('');
  const [cardId, setCardId] = useState<string | null>(cards[0]?.id ?? null);
  const [paidWith, setPaidWith] = useState<'card' | 'driver'>(cards.length ? 'card' : 'driver');
  const [driver, setDriver] = useState<string | null>(me?.id ?? null);
  const [vanId, setVanId] = useState<string | null>(myShift?.vanId ?? d.drivers.find((x) => x.employeeId === me?.id)?.vanId ?? null);
  const [sheet, setSheet] = useState<'card' | 'van' | 'driver' | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' | 'info' } | null>(null);
  const [busy, setBusy] = useState(false);
  const back = (me ? '/delivery/fuel-tolls' : '/delivery/fuel') as Href;
  const cardLabel = (id: string | null) => {
    const c = d.fuelCards.find((x) => x.id === id);
    return c ? `${c.provider || 'Fuel card'} •••• ${c.last4}` : 'No card';
  };

  async function snap() {
    const res = await takePhoto();
    if (res.error) return setMessage({ text: res.error, tone: 'error' });
    if (!res.photo) return;
    setPhoto(res.photo);
    setBusy(true);
    setMessage({ text: 'Reading the receipt…', tone: 'info' });
    const up = await uploadPhoto('receipt', res.photo);
    if (up.error || !up.path) {
      setBusy(false);
      return setMessage({ text: up.error ?? 'Couldn’t upload.', tone: 'error' });
    }
    setPath(up.path);
    const read = await readFuelReceipt(up.path);
    setBusy(false);
    if (!read.reading) return setMessage({ text: read.error ?? 'Couldn’t read it. Type the details in.', tone: 'error' });
    const r = read.reading;
    if (r.date) setDay(r.date);
    if (r.time) setTime(r.time);
    if (r.litres) setLitres(String(r.litres));
    if (r.amount) setAmount(String(r.amount));
    if (r.station) setStation(r.station);
    if (r.fuelType) setFuelType(r.fuelType);
    if (r.odometer) setOdo(String(r.odometer));
    setMessage({ text: 'Filled in from the receipt. Check it, then save.', tone: 'ok' });
  }

  async function save() {
    const total = numOrNull(amount);
    if (!total || total <= 0) return setMessage({ text: 'Enter the total paid.', tone: 'error' });
    setBusy(true);
    const res = await addFuelFills([
      {
        cardId: paidWith === 'card' ? cardId : null,
        employeeId: driver,
        vanId,
        filledAt: toTimestamp(day, time),
        litres: numOrNull(litres),
        amount: total,
        station,
        fuelType,
        odometerKm: numOrNull(odo),
        receiptPath: path,
        source: path ? 'receipt' : 'manual',
        paidWith,
      },
    ]);
    setBusy(false);
    if (res.error) return setMessage({ text: res.error, tone: 'error' });
    goBack(back);
  }

  return (
    <OwnerScreen>
      <Stack.Screen options={{ headerShown: false }} />
      <PageHeader title="Add a fill-up" subtitle="Photo the receipt and we’ll read it." onBack={() => goBack(back)} />
      <Message text={message?.text ?? null} tone={message?.tone} />
      <Card>
        {photo ? <Image source={{ uri: photo.uri }} style={styles.photo} contentFit="cover" accessibilityLabel="Receipt" /> : null}
        <Button label={busy && !path ? 'Reading…' : photo ? 'Retake receipt photo' : 'Photo the receipt'} icon={DlIcons.camera} onPress={snap} disabled={busy} />
      </Card>
      <Card>
        <View style={st.row}>
          <View style={st.flex}>
            <DateField label="Date" value={fromDayKey(day)} onChange={(x) => setDay(dayKey(x))} />
          </View>
          <View style={st.flex}>
            <TimeField label="Time" value={time} onChange={setTime} />
          </View>
        </View>
        <View style={st.row}>
          <View style={st.flex}>
            <FormField label="Total ($)">
              <TextField value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" accessibilityLabel="Total" />
            </FormField>
          </View>
          <View style={st.flex}>
            <FormField label="Litres">
              <TextField value={litres} onChangeText={setLitres} keyboardType="decimal-pad" placeholder="0.0" accessibilityLabel="Litres" />
            </FormField>
          </View>
        </View>
        <FormField label="Station">
          <TextField value={station} onChangeText={setStation} placeholder="e.g. Shell Eagle Farm" maxLength={120} accessibilityLabel="Station" />
        </FormField>
        <FormField label="Fuel">
          <Pills options={['Diesel', 'Unleaded 91', 'Premium 95', 'Premium 98', 'E10', 'AdBlue'].map((x) => ({ id: x, label: x }))} value={fuelType} onChange={setFuelType} />
        </FormField>
        <FormField label="Odometer (km, optional)">
          <TextField value={odo} onChangeText={setOdo} keyboardType="number-pad" accessibilityLabel="Odometer" />
        </FormField>
      </Card>
      <Card>
        <FormField label="Paid with">
          <Choice
            label="Paid with"
            options={[
              { id: 'card', label: 'Fuel card' },
              { id: 'driver', label: me ? 'My own money' : 'Driver’s own money' },
            ]}
            value={paidWith}
            onChange={setPaidWith}
          />
        </FormField>
        {paidWith === 'card' ? <ListRow first icon={DlIcons.fuel} title={cardLabel(cardId)} detail="Which card" onPress={() => setSheet('card')} /> : null}
        <ListRow first={paidWith !== 'card'} icon={DlIcons.truck} title={d.vans.find((v) => v.id === vanId)?.name ?? 'No van'} detail="Which van" onPress={() => setSheet('van')} />
        {!me ? <ListRow icon={DlIcons.person} title={d.drivers.find((x) => x.employeeId === driver)?.name ?? 'No driver'} detail="Who filled up" onPress={() => setSheet('driver')} /> : null}
      </Card>
      <Button label={busy ? 'Saving…' : 'Save fill-up'} onPress={save} disabled={busy || d.sample} />
      <OptionSheet visible={sheet === 'card'} title="Which card?" options={['No card', ...cards.map((c) => cardLabel(c.id))]} value={cardLabel(cardId)} onClose={() => setSheet(null)} onSelect={(l) => setCardId(cards.find((c) => cardLabel(c.id) === l)?.id ?? null)} />
      <OptionSheet visible={sheet === 'van'} title="Which van?" options={['No van', ...d.vans.map((v) => v.name)]} value={d.vans.find((v) => v.id === vanId)?.name ?? 'No van'} onClose={() => setSheet(null)} onSelect={(n) => setVanId(d.vans.find((v) => v.name === n)?.id ?? null)} />
      <OptionSheet visible={sheet === 'driver'} title="Who filled up?" options={['No driver', ...d.drivers.map((x) => x.name)]} value={d.drivers.find((x) => x.employeeId === driver)?.name ?? 'No driver'} onClose={() => setSheet(null)} onSelect={(n) => setDriver(d.drivers.find((x) => x.name === n)?.employeeId ?? null)} />
    </OwnerScreen>
  );
}

export function FuelCardAddScreen() {
  const d = useDelivery();
  const me = useCurrentEmployee();
  const [number, setNumber] = useState('');
  const [provider, setProvider] = useState('');
  const [expiry, setExpiry] = useState('');
  const [daily, setDaily] = useState('');
  const [weekly, setWeekly] = useState('');
  const [driver, setDriver] = useState<string | null>(null);
  const [vanId, setVanId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'van' | 'driver' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const back = (me ? '/delivery/fuel-tolls' : '/delivery/fuel') as Href;

  async function save() {
    setBusy(true);
    const err = await addFuelCard({ number, provider, expiry, employeeId: driver, vanId, dailyLimit: numOrNull(daily), weeklyLimit: numOrNull(weekly) });
    setBusy(false);
    // Don't keep the number in memory once it's saved.
    setNumber('');
    if (err) return setError(err);
    goBack(back);
  }

  return (
    <OwnerScreen>
      <Stack.Screen options={{ headerShown: false }} />
      <PageHeader title="Add a fuel card" onBack={() => goBack(back)} />
      <Message text={error} />
      <Card>
        <FormField label="Provider">
          <TextField value={provider} onChangeText={setProvider} placeholder="e.g. Shell Card, Ampol, BP Plus, Fuelcard" maxLength={40} accessibilityLabel="Provider" />
        </FormField>
        <FormField label="Card number">
          <TextField value={number} onChangeText={(t) => setNumber(t.replace(/\D/g, '').slice(0, 19).replace(/(.{4})/g, '$1 ').trim())} keyboardType="number-pad" autoComplete="off" placeholder="0000 0000 0000 0000" accessibilityLabel="Card number" />
        </FormField>
        <Text style={st.small}>Stored encrypted. After saving, only the last 4 digits can be seen, by anyone.</Text>
        <FormField label="Expiry (optional)">
          <TextField value={expiry} onChangeText={(t) => setExpiry(t.replace(/\D/g, '').slice(0, 4).replace(/^(\d{2})(\d)/, '$1/$2'))} keyboardType="number-pad" placeholder="MM/YY" accessibilityLabel="Expiry" />
        </FormField>
      </Card>
      {!me ? (
        <Card title="Who uses it">
          <ListRow first icon={DlIcons.person} title={d.drivers.find((x) => x.employeeId === driver)?.name ?? 'Any driver'} detail="Driver" onPress={() => setSheet('driver')} />
          <ListRow icon={DlIcons.truck} title={d.vans.find((v) => v.id === vanId)?.name ?? 'Any van'} detail="Van" onPress={() => setSheet('van')} />
          <View style={st.row}>
            <View style={st.flex}>
              <FormField label="Daily limit ($)">
                <TextField value={daily} onChangeText={setDaily} keyboardType="decimal-pad" placeholder="e.g. 150" accessibilityLabel="Daily limit" />
              </FormField>
            </View>
            <View style={st.flex}>
              <FormField label="Weekly limit ($)">
                <TextField value={weekly} onChangeText={setWeekly} keyboardType="decimal-pad" placeholder="e.g. 500" accessibilityLabel="Weekly limit" />
              </FormField>
            </View>
          </View>
        </Card>
      ) : null}
      <Button label={busy ? 'Saving…' : 'Save card'} onPress={save} disabled={busy || d.sample} />
      <OptionSheet visible={sheet === 'driver'} title="Which driver?" options={['Any driver', ...d.drivers.map((x) => x.name)]} value={null} onClose={() => setSheet(null)} onSelect={(n) => setDriver(d.drivers.find((x) => x.name === n)?.employeeId ?? null)} />
      <OptionSheet visible={sheet === 'van'} title="Which van?" options={['Any van', ...d.vans.map((v) => v.name)]} value={null} onClose={() => setSheet(null)} onSelect={(n) => setVanId(d.vans.find((v) => v.name === n)?.id ?? null)} />
    </OwnerScreen>
  );
}

type Tab = 'fills' | 'cards' | 'alerts';

export function FuelScreen() {
  const d = useDelivery();
  const [tab, setTab] = useState<Tab>('fills');
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState<string | null>(null);
  const [limits, setLimits] = useState<{ id: string; daily: string; weekly: string } | null>(null);
  const today = todayKey();
  const week = weekStartKey(today);
  const thisWeek = d.fuelFills.filter((f) => localParts(f.filledAt).date >= week);
  const lastWeek = d.fuelFills.filter((f) => {
    const k = localParts(f.filledAt).date;
    return k >= addDaysKey(week, -7) && k < week;
  });
  const spend = thisWeek.reduce((s, f) => s + f.amount, 0);
  const litres = thisWeek.reduce((s, f) => s + (f.litres ?? 0), 0);
  const alerts = fuelAlerts(d);
  const name = (id: string | null) => d.drivers.find((x) => x.employeeId === id)?.name ?? null;
  const van = (id: string | null) => d.vans.find((v) => v.id === id)?.name ?? null;

  async function importCsv() {
    const file = await pickCsvText();
    if (file.error) return setMessage({ text: file.error, tone: 'error' });
    if (file.text === null) return;
    const parsed = parseFuelCsv(file.text);
    if (parsed.error) return setMessage({ text: parsed.error, tone: 'error' });
    setBusy(true);
    const res = await addFuelFills(
      parsed.rows.map((r) => {
        const card = d.fuelCards.find((c) => c.last4 && c.last4 === r.last4) ?? null;
        return {
          cardId: card?.id ?? null,
          employeeId: card?.employeeId ?? null,
          vanId: card?.vanId ?? null,
          filledAt: toTimestamp(r.day, r.time),
          litres: r.litres,
          amount: r.amount,
          station: r.station,
          fuelType: r.fuelType,
          odometerKm: r.odometerKm,
          receiptPath: null,
          source: 'csv' as const,
          paidWith: 'card' as const,
          externalRef: r.reference,
        };
      }),
    );
    setBusy(false);
    const unmatched = parsed.rows.filter((r) => !d.fuelCards.some((c) => c.last4 === r.last4)).length;
    setMessage(
      res.error
        ? { text: res.error, tone: 'error' }
        : { text: `${res.added} fill-up${res.added === 1 ? '' : 's'} imported${parsed.rows.length - res.added ? ` (${parsed.rows.length - res.added} already there)` : ''}${unmatched ? `. ${unmatched} didn’t match a card: add the card so they’re linked next time` : ''}.`, tone: 'ok' },
    );
  }

  return (
    <OwnerScreen>
      <PageHeader title="Fuel" subtitle="Cards, fill-ups and alerts." onBack={() => goBack('/delivery/dashboard' as Href)} />
      {d.sample ? <SampleBanner /> : null}
      <Message text={message?.text ?? null} tone={message?.tone} />
      <Tiles columns={3}>
        <Tile label="This week" value={money(spend)} sub={`Last week ${money(lastWeek.reduce((s, f) => s + f.amount, 0))}`} />
        <Tile label="Litres" value={litres ? litres.toFixed(0) : '0'} sub={litres ? `${money(spend / litres)}/L` : undefined} />
        <Tile label="Alerts" value={String(alerts.length)} tone={alerts.length ? 'warn' : undefined} onPress={() => setTab('alerts')} />
      </Tiles>
      <View style={st.buttons}>
        <View style={st.flex}>
          <Button fill label="Add fill-up" icon={DlIcons.camera} onPress={() => router.push('/delivery/fuel-add' as Href)} />
        </View>
        <View style={st.flex}>
          <Button fill variant="secondary" label={busy ? 'Importing…' : 'Import CSV'} icon={DlIcons.upload} onPress={importCsv} disabled={busy || d.sample} />
        </View>
      </View>
      <Pills
        options={[
          { id: 'fills', label: `Fill-ups (${d.fuelFills.length})` },
          { id: 'cards', label: `Cards (${d.fuelCards.length})` },
          { id: 'alerts', label: `Alerts (${alerts.length})` },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'fills' ? (
        <Card>
          {d.fuelFills.length === 0 ? (
            <EmptyState icon={DlIcons.fuel} message="No fill-ups yet. Drivers add them from a receipt photo, or import your fuel card statement." />
          ) : (
            <View>
              {d.fuelFills.slice(0, 100).map((f, i) => (
                <ListRow
                  key={f.id}
                  first={i === 0}
                  icon={DlIcons.fuel}
                  title={`${money(f.amount)}${f.litres ? ` · ${f.litres} L` : ''} · ${f.station || 'Fuel'}`}
                  detail={[`${shortDay(localParts(f.filledAt).date)} ${localParts(f.filledAt).time}`, name(f.employeeId), van(f.vanId), f.paidWith === 'driver' ? 'driver paid' : f.cardId ? `•••• ${d.fuelCards.find((c) => c.id === f.cardId)?.last4 ?? ''}` : null].filter(Boolean).join(' · ')}
                  right={<Tag text={f.source === 'csv' ? 'CSV' : f.source === 'receipt' ? 'Receipt' : 'Typed'} />}
                />
              ))}
            </View>
          )}
        </Card>
      ) : tab === 'cards' ? (
        <>
          <Card>
            {d.fuelCards.length === 0 ? (
              <EmptyState icon={DlIcons.fuel} message="No fuel cards yet." />
            ) : (
              <View>
                {d.fuelCards.map((c, i) => (
                  <ListRow
                    key={c.id}
                    first={i === 0}
                    icon={DlIcons.fuel}
                    title={`${c.provider || 'Fuel card'} •••• ${c.last4}`}
                    detail={[name(c.employeeId) ?? 'Any driver', van(c.vanId), c.expiry && `exp ${c.expiry}`, c.dailyLimit ? `${money(c.dailyLimit)}/day` : null, c.weeklyLimit ? `${money(c.weeklyLimit)}/week` : null, c.addedBy === 'driver' ? 'added by driver' : null].filter(Boolean).join(' · ')}
                    right={!c.active ? <Tag text="Stopped" tone="danger" /> : undefined}
                    onPress={() => setLimits({ id: c.id, daily: c.dailyLimit?.toString() ?? '', weekly: c.weeklyLimit?.toString() ?? '' })}
                  />
                ))}
              </View>
            )}
          </Card>
          <Button variant="secondary" label="Add a fuel card" icon={DlIcons.plus} onPress={() => router.push('/delivery/fuel-card-add' as Href)} />
          {limits ? (
            <Card title={`Card •••• ${d.fuelCards.find((c) => c.id === limits.id)?.last4 ?? ''}`}>
              <View style={st.row}>
                <View style={st.flex}>
                  <FormField label="Daily limit ($)">
                    <TextField value={limits.daily} onChangeText={(daily) => setLimits({ ...limits, daily })} keyboardType="decimal-pad" accessibilityLabel="Daily limit" />
                  </FormField>
                </View>
                <View style={st.flex}>
                  <FormField label="Weekly limit ($)">
                    <TextField value={limits.weekly} onChangeText={(weekly) => setLimits({ ...limits, weekly })} keyboardType="decimal-pad" accessibilityLabel="Weekly limit" />
                  </FormField>
                </View>
              </View>
              <Button
                label="Save limits"
                disabled={d.sample}
                onPress={async () => {
                  const err = await updateFuelCard(limits.id, { dailyLimit: numOrNull(limits.daily), weeklyLimit: numOrNull(limits.weekly) });
                  setMessage(err ? { text: err, tone: 'error' } : { text: 'Limits saved.', tone: 'ok' });
                  if (!err) setLimits(null);
                }}
              />
              <Button
                variant="secondary"
                label={d.fuelCards.find((c) => c.id === limits.id)?.active ? 'Stop this card (lost / left)' : 'Start using it again'}
                disabled={d.sample}
                onPress={async () => {
                  const card = d.fuelCards.find((c) => c.id === limits.id);
                  const err = await updateFuelCard(limits.id, { active: !card?.active });
                  setMessage(err ? { text: err, tone: 'error' } : { text: 'Saved.', tone: 'ok' });
                }}
              />
              <Button variant="secondary" label="Delete card" onPress={() => setRemove(limits.id)} disabled={d.sample} />
            </Card>
          ) : null}
        </>
      ) : (
        <Card>
          {alerts.length === 0 ? (
            <EmptyState icon={DlIcons.check} message="No fuel alerts. We check for cards over their limit, more litres than the tank holds, two fills close together and fuel bought off shift." />
          ) : (
            <View>
              {alerts.map((a, i) => (
                <ListRow key={a.id} first={i === 0} icon={DlIcons.warn} tone={a.severity === 'high' ? 'danger' : 'warn'} title={a.title} detail={a.detail} />
              ))}
            </View>
          )}
        </Card>
      )}
      <Section title="CSV statements" />
      <Text style={st.small}>Download your fuel card statement as CSV (Shell Card, Ampol, BP Plus, Fuelcard, Motorpass…) and import it. Fill-ups are matched to cards by their last 4 digits, and the same line is never imported twice.</Text>
      <ConfirmDialog
        visible={!!remove}
        message="Delete this card? Its fill-ups are kept."
        confirmLabel="Delete"
        onCancel={() => setRemove(null)}
        onConfirm={async () => {
          const id = remove!;
          setRemove(null);
          setLimits(null);
          const err = await deleteFuelCard(id);
          setMessage(err ? { text: err, tone: 'error' } : { text: 'Card deleted.', tone: 'ok' });
        }}
      />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  photo: { width: '100%', height: 220, borderRadius: Radius.medium },
});
