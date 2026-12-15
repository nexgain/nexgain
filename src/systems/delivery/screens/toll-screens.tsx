// NexGain Delivery & Logistics: tolls and fines.
//   TollsScreen (/delivery/tolls, owner): Tolls and Fines tabs.
//     Tolls: import a Linkt statement (CSV). Each trip is matched to a driver by
//     their e-tag, the van's tag / rego, or who was clocked in to that van at
//     the time. Settlement: take it off their pay / invoice, pay them back,
//     the business pays, or they pay the business directly. "Owed by / to
//     drivers" totals each driver (an invoice to or from them); subcontractors'
//     open tolls go on their next weekly invoice automatically.
//     Fines: speeding, parking, red light... who was driving, due date, nominate
//     the driver, who pays; driver-paid fines come off a subcontractor's invoice.
//   TollAddScreen (/delivery/toll-add): the owner types a toll, or a driver
//     claims one they paid on their own tag.
//   FineScreen (/delivery/fine/[id] or "new"): add or edit a fine.
//   DriverFuelTollsScreen (the driver's Fuel & tolls tab).
import { useState } from 'react';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { DateField, FormField, OptionSheet, TextField, TimeField } from '@/components/owner/form';
import { Button, Card, EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { localParts, toTimestamp, todayKey } from '@/data/business-time';
import { useCurrentEmployee } from '@/data/current-employee';

import { Choice, DlIcons, dlStyles as st, ListRow, Message, Pills, SampleBanner, Section, Tag, Tile, Tiles } from '../components/dl-ui';
import { parseLinktCsv } from '../data/csv';
import { addTolls, deleteFine, driverAt, saveFine, updateTolls, useDelivery, type TollDraft } from '../data/delivery';
import { dayKey, fromDayKey, money, numOrNull, shortDay } from '../data/numbers';
import { currentAgreement } from '../data/pay-logic';
import { FINE_KIND_LABEL, FINE_STATUS_LABEL, type DeliveryData, type FineKind, type FineStatus, type PaidBy, type Toll, type TollSettlement } from '../data/types';
import { pickCsvText } from './manifest-screens';

const SETTLEMENT_LABEL: Record<TollSettlement, string> = { deduct: 'Off their pay / invoice', reimburse: 'Pay them back', business: 'Business pays', direct: 'They pay us directly' };
const when = (iso: string) => `${shortDay(localParts(iso).date)} ${localParts(iso).time}`;

/** Who a toll belongs to: their e-tag, then the van's tag / rego. */
function matchTag(d: DeliveryData, tag: string) {
  const t = tag.replace(/\s+/g, '').toUpperCase();
  if (!t) return { employeeId: null as string | null, vanId: null as string | null };
  const driver = d.drivers.find((x) => x.etagNumber && x.etagNumber.replace(/\s+/g, '').toUpperCase() === t);
  const van = d.vans.find((v) => (v.etagNumber && v.etagNumber.replace(/\s+/g, '').toUpperCase() === t) || (v.rego && v.rego.toUpperCase() === t));
  return { employeeId: driver?.employeeId ?? null, vanId: van?.id ?? driver?.vanId ?? null };
}

/** What each driver owes (tolls charged to them) or is owed (tolls to pay back), open tolls only. */
export function tollTotals(d: DeliveryData) {
  const out = new Map<string, { owes: number; owed: number; ids: string[] }>();
  for (const t of d.tolls) {
    if (t.status !== 'open' || !t.employeeId || t.settlement === 'business') continue;
    const row = out.get(t.employeeId) ?? { owes: 0, owed: 0, ids: [] };
    if (t.direction === 'charge_driver') row.owes += t.amount;
    else row.owed += t.amount;
    row.ids.push(t.id);
    out.set(t.employeeId, row);
  }
  return out;
}

export function TollsScreen() {
  const d = useDelivery();
  const [tab, setTab] = useState<'tolls' | 'fines'>('tolls');
  const [filter, setFilter] = useState<'open' | 'unmatched' | 'all'>('open');
  const [picked, setPicked] = useState<Toll | null>(null);
  const [sheet, setSheet] = useState<'driver' | 'settle' | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const [busy, setBusy] = useState(false);
  const name = (id: string | null) => d.drivers.find((x) => x.employeeId === id)?.name ?? null;
  const shown = d.tolls.filter((t) => (filter === 'all' ? true : filter === 'unmatched' ? !t.employeeId : t.status === 'open'));
  const totals = tollTotals(d);
  const open = d.tolls.filter((t) => t.status === 'open');

  async function importLinkt() {
    const file = await pickCsvText();
    if (file.error) return setMessage({ text: file.error, tone: 'error' });
    if (file.text === null) return;
    const parsed = parseLinktCsv(file.text);
    if (parsed.error) return setMessage({ text: parsed.error, tone: 'error' });
    setBusy(true);
    const list: TollDraft[] = [];
    for (const r of parsed.rows) {
      const tripAt = toTimestamp(r.day, r.time);
      let { employeeId, vanId } = matchTag(d, r.tagOrPlate);
      // A van's tag: whoever was clocked in to that van then.
      if (!employeeId && vanId) employeeId = await driverAt(vanId, tripAt);
      const a = employeeId ? currentAgreement(d.agreements, employeeId) : null;
      const driverPays = a?.tollsPaidBy === 'driver';
      list.push({ employeeId, vanId, direction: 'charge_driver', tripAt, road: r.road, amount: r.amount, tagOrPlate: r.tagOrPlate, reference: r.reference, source: 'linkt', settlement: driverPays ? 'deduct' : 'business' });
    }
    const res = await addTolls(list);
    setBusy(false);
    const unmatched = list.filter((t) => !t.employeeId).length;
    setMessage(
      res.error
        ? { text: res.error, tone: 'error' }
        : { text: `${res.added} toll${res.added === 1 ? '' : 's'} imported${list.length - res.added ? ` (${list.length - res.added} already there)` : ''}.${unmatched ? ` ${unmatched} couldn’t be matched to a driver: tap them to choose.` : ''} Tolls are charged to drivers whose pay agreement says they pay tolls; the rest are the business’s.`, tone: 'ok' },
    );
  }

  return (
    <OwnerScreen>
      <PageHeader title="Tolls & fines" onBack={() => goBack('/delivery/dashboard' as Href)} />
      {d.sample ? <SampleBanner /> : null}
      <Message text={message?.text ?? null} tone={message?.tone} />
      <Pills
        options={[
          { id: 'tolls', label: `Tolls (${open.length} open)` },
          { id: 'fines', label: `Fines (${d.fines.filter((f) => f.status === 'new' || f.status === 'nominated').length} open)` },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'fines' ? (
        <FinesTab />
      ) : (
        <>
          <Tiles columns={3}>
            <Tile label="Open tolls" value={money(open.reduce((s, t) => s + t.amount, 0))} />
            <Tile label="Drivers owe" value={money([...totals.values()].reduce((s, x) => s + x.owes, 0))} />
            <Tile label="To pay back" value={money([...totals.values()].reduce((s, x) => s + x.owed, 0))} />
          </Tiles>
          <View style={st.buttons}>
            <View style={st.flex}>
              <Button fill label={busy ? 'Importing…' : 'Import Linkt CSV'} icon={DlIcons.upload} onPress={importLinkt} disabled={busy || d.sample} />
            </View>
            <View style={st.flex}>
              <Button fill variant="secondary" label="Add a toll" icon={DlIcons.plus} onPress={() => router.push('/delivery/toll-add' as Href)} />
            </View>
          </View>

          <Section title="Owed by / to drivers" />
          <Card>
            {totals.size === 0 ? (
              <Text style={st.muted}>Nothing owed either way.</Text>
            ) : (
              <View>
                {[...totals].map(([id, t], i) => {
                  const kind = d.drivers.find((x) => x.employeeId === id)?.kind;
                  const net = t.owes - t.owed;
                  return (
                    <ListRow
                      key={id}
                      first={i === 0}
                      icon={DlIcons.person}
                      title={`${name(id) ?? 'Driver'}: ${net >= 0 ? `owes ${money(net)}` : `is owed ${money(-net)}`}`}
                      detail={kind === 'subcontractor' ? `Charged ${money(t.owes)} · to pay back ${money(t.owed)}. Goes on their next weekly invoice automatically.` : `Charged ${money(t.owes)} · to pay back ${money(t.owed)}. Add it to their next pay (only take money off pay with their written OK), or mark it settled.`}
                      right={
                        <Button
                          variant="secondary"
                          label="Settled"
                          onPress={async () => {
                            const err = await updateTolls(t.ids, { status: 'settled' });
                            setMessage(err ? { text: err, tone: 'error' } : { text: `${name(id)}’s tolls marked settled.`, tone: 'ok' });
                          }}
                        />
                      }
                    />
                  );
                })}
              </View>
            )}
          </Card>

          <Section title="Trips" />
          <Pills
            options={[
              { id: 'open', label: 'Open' },
              { id: 'unmatched', label: `No driver (${d.tolls.filter((t) => !t.employeeId).length})` },
              { id: 'all', label: 'All' },
            ]}
            value={filter}
            onChange={setFilter}
          />
          <Card>
            {shown.length === 0 ? (
              <EmptyState icon={DlIcons.toll} message="No tolls here. Download your Linkt statement as CSV and import it." />
            ) : (
              <View>
                {shown.slice(0, 200).map((t, i) => (
                  <ListRow
                    key={t.id}
                    first={i === 0}
                    icon={DlIcons.toll}
                    tone={!t.employeeId ? 'warn' : undefined}
                    title={`${money(t.amount)} · ${t.road || 'Toll'}`}
                    detail={[when(t.tripAt), name(t.employeeId) ?? 'No driver', t.direction === 'reimburse_driver' ? 'driver paid it' : null, SETTLEMENT_LABEL[t.settlement], t.invoiceId ? 'on their invoice' : null].filter(Boolean).join(' · ')}
                    right={t.status === 'settled' ? <Tag text="Settled" tone="success" /> : undefined}
                    onPress={() => setPicked(t)}
                  />
                ))}
              </View>
            )}
          </Card>
          {picked ? (
            <Card title={`${money(picked.amount)} · ${picked.road || 'Toll'}`}>
              <ListRow first icon={DlIcons.person} title={name(picked.employeeId) ?? 'No driver'} detail="Who was driving (tap to change)" onPress={() => setSheet('driver')} />
              <ListRow icon={DlIcons.money} title={SETTLEMENT_LABEL[picked.settlement]} detail="How it’s settled (tap to change)" onPress={() => setSheet('settle')} />
              <Button
                variant="secondary"
                label={picked.status === 'settled' ? 'Mark as open' : 'Mark settled'}
                onPress={async () => {
                  const err = await updateTolls([picked.id], { status: picked.status === 'settled' ? 'open' : 'settled' });
                  setMessage(err ? { text: err, tone: 'error' } : { text: 'Saved.', tone: 'ok' });
                  setPicked(null);
                }}
              />
            </Card>
          ) : null}
          <Text style={st.small}>Linkt: Account › Statements › download as CSV. Other e-tag providers work too if the file has a date and an amount column. The same trip is never imported twice.</Text>
        </>
      )}
      <OptionSheet
        visible={sheet === 'driver'}
        title="Who was driving?"
        options={['No driver', ...d.drivers.map((x) => x.name)]}
        value={name(picked?.employeeId ?? null)}
        onClose={() => setSheet(null)}
        onSelect={async (n) => {
          if (!picked) return;
          const err = await updateTolls([picked.id], { employeeId: d.drivers.find((x) => x.name === n)?.employeeId ?? null });
          setMessage(err ? { text: err, tone: 'error' } : { text: 'Driver set.', tone: 'ok' });
          setPicked(null);
        }}
      />
      <OptionSheet
        visible={sheet === 'settle'}
        title="How is it settled?"
        options={Object.values(SETTLEMENT_LABEL)}
        value={picked ? SETTLEMENT_LABEL[picked.settlement] : null}
        onClose={() => setSheet(null)}
        onSelect={async (label) => {
          if (!picked) return;
          const settlement = (Object.keys(SETTLEMENT_LABEL) as TollSettlement[]).find((k) => SETTLEMENT_LABEL[k] === label)!;
          const err = await updateTolls([picked.id], { settlement, ...(settlement === 'business' ? { status: 'settled' as const } : {}) });
          setMessage(err ? { text: err, tone: 'error' } : { text: 'Saved.', tone: 'ok' });
          setPicked(null);
        }}
      />
    </OwnerScreen>
  );
}

function FinesTab() {
  const d = useDelivery();
  const name = (id: string | null) => d.drivers.find((x) => x.employeeId === id)?.name ?? null;
  const today = todayKey();
  return (
    <>
      <Button label="Add a fine" icon={DlIcons.plus} onPress={() => router.push({ pathname: '/delivery/fine/[id]', params: { id: 'new' } } as Href)} />
      <Card>
        {d.fines.length === 0 ? (
          <EmptyState icon={DlIcons.doc} message="No fines. When one arrives, add it here: we work out who was driving and remind you before it’s due." />
        ) : (
          <View>
            {d.fines.map((f, i) => {
              const overdue = f.dueOn && f.dueOn < today && (f.status === 'new' || f.status === 'nominated');
              return (
                <ListRow
                  key={f.id}
                  first={i === 0}
                  icon={DlIcons.doc}
                  tone={overdue ? 'danger' : undefined}
                  title={`${FINE_KIND_LABEL[f.kind]} · ${money(f.amount)}`}
                  detail={[when(f.offenceAt), name(f.employeeId) ?? 'Driver not known', f.dueOn && `due ${shortDay(f.dueOn)}`, f.paidBy === 'driver' ? 'driver pays' : 'business pays'].filter(Boolean).join(' · ')}
                  right={<Tag text={overdue ? 'Overdue' : FINE_STATUS_LABEL[f.status]} tone={overdue ? 'danger' : f.status === 'paid' || f.status === 'deducted' ? 'success' : f.status === 'new' ? 'warning' : 'info'} />}
                  onPress={() => router.push(`/delivery/fine/${f.id}` as Href)}
                />
              );
            })}
          </View>
        )}
      </Card>
      <Text style={st.small}>Nominating: tell the road authority who was driving (on the back of the notice or their website) so the demerit points go to them. Fines a subcontractor pays come off their next weekly invoice.</Text>
    </>
  );
}

export function FineScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const d = useDelivery();
  const isNew = id === 'new';
  const existing = d.fines.find((f) => f.id === id) ?? null;
  const now = localParts(new Date().toISOString());
  const [kind, setKind] = useState<FineKind>('speeding');
  const [day, setDay] = useState(now.date);
  const [time, setTime] = useState('12:00');
  const [location, setLocation] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [dueOn, setDueOn] = useState<string | null>(null);
  const [status, setStatus] = useState<FineStatus>('new');
  const [paidBy, setPaidBy] = useState<PaidBy>('driver');
  const [vanId, setVanId] = useState<string | null>(null);
  const [driver, setDriver] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [ready, setReady] = useState(isNew);
  const [sheet, setSheet] = useState<'van' | 'driver' | 'status' | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' | 'info' } | null>(null);

  // Fill the form once the data has loaded (once only).
  if (!(ready || !existing)) {
    const p = localParts(existing.offenceAt);
    setKind(existing.kind);
    setDay(p.date);
    setTime(p.time);
    setLocation(existing.location);
    setAmount(String(existing.amount));
    setReference(existing.reference);
    setDueOn(existing.dueOn);
    setStatus(existing.status);
    setPaidBy(existing.paidBy);
    setVanId(existing.vanId);
    setDriver(existing.employeeId);
    setNotes(existing.notes);
    setReady(true);
  }

  async function findDriver() {
    if (!vanId) return setMessage({ text: 'Choose the van first.', tone: 'error' });
    const who = await driverAt(vanId, toTimestamp(day, time));
    if (!who) return setMessage({ text: 'Nobody was clocked in to that van then.', tone: 'info' });
    setDriver(who);
    const a = currentAgreement(d.agreements, who);
    if (a) setPaidBy(a.finesPaidBy);
    setMessage({ text: `${d.drivers.find((x) => x.employeeId === who)?.name ?? 'A driver'} was driving.`, tone: 'ok' });
  }

  async function save() {
    const amt = numOrNull(amount);
    if (amt === null) return setMessage({ text: 'Enter the amount.', tone: 'error' });
    const err = await saveFine({ id: isNew ? undefined : id, employeeId: driver, vanId, kind, offenceAt: toTimestamp(day, time), location, amount: amt, reference, dueOn, status, paidBy, notes });
    if (err) return setMessage({ text: err, tone: 'error' });
    goBack('/delivery/tolls' as Href);
  }

  return (
    <OwnerScreen>
      <PageHeader title={isNew ? 'Add a fine' : 'Fine'} onBack={() => goBack('/delivery/tolls' as Href)} />
      <Message text={message?.text ?? null} tone={message?.tone} />
      <Card>
        <FormField label="What for">
          <Pills options={(Object.keys(FINE_KIND_LABEL) as FineKind[]).map((k) => ({ id: k, label: FINE_KIND_LABEL[k] }))} value={kind} onChange={setKind} />
        </FormField>
        <View style={st.row}>
          <View style={st.flex}>
            <DateField label="Date" value={fromDayKey(day)} onChange={(x) => setDay(dayKey(x))} />
          </View>
          <View style={st.flex}>
            <TimeField label="Time" value={time} onChange={setTime} />
          </View>
        </View>
        <FormField label="Where">
          <TextField value={location} onChangeText={setLocation} maxLength={160} accessibilityLabel="Location" />
        </FormField>
        <View style={st.row}>
          <View style={st.flex}>
            <FormField label="Amount ($)">
              <TextField value={amount} onChangeText={setAmount} keyboardType="decimal-pad" accessibilityLabel="Amount" />
            </FormField>
          </View>
          <View style={st.flex}>
            <FormField label="Notice number">
              <TextField value={reference} onChangeText={setReference} maxLength={80} accessibilityLabel="Notice number" />
            </FormField>
          </View>
        </View>
        <FormField label="Due date">
          <DateField label="Due date" value={fromDayKey(dueOn ?? now.date)} onChange={(x) => setDueOn(dayKey(x))} />
        </FormField>
      </Card>
      <Card title="Who was driving">
        <ListRow first icon={DlIcons.truck} title={d.vans.find((v) => v.id === vanId)?.name ?? 'Choose the van'} detail="Van" onPress={() => setSheet('van')} />
        <ListRow icon={DlIcons.person} title={d.drivers.find((x) => x.employeeId === driver)?.name ?? 'Not known yet'} detail="Driver (tap to choose)" onPress={() => setSheet('driver')} />
        <Button variant="secondary" label="Find who was driving" onPress={findDriver} disabled={d.sample} />
        <FormField label="Who pays">
          <Choice
            label="Who pays"
            options={[
              { id: 'driver', label: 'The driver' },
              { id: 'business', label: 'The business' },
            ]}
            value={paidBy}
            onChange={setPaidBy}
          />
        </FormField>
        <ListRow icon={DlIcons.doc} title={FINE_STATUS_LABEL[status]} detail="Status (tap to change)" onPress={() => setSheet('status')} />
        <FormField label="Notes">
          <TextField value={notes} onChangeText={setNotes} multiline maxLength={1000} accessibilityLabel="Notes" />
        </FormField>
      </Card>
      <Button label="Save" onPress={save} disabled={d.sample} />
      {!isNew ? <Button variant="secondary" label="Delete" onPress={() => setConfirm(true)} disabled={d.sample} /> : null}
      <OptionSheet visible={sheet === 'van'} title="Which van?" options={['No van', ...d.vans.map((v) => v.name)]} value={null} onClose={() => setSheet(null)} onSelect={(n) => setVanId(d.vans.find((v) => v.name === n)?.id ?? null)} />
      <OptionSheet visible={sheet === 'driver'} title="Who was driving?" options={['Not known', ...d.drivers.map((x) => x.name)]} value={null} onClose={() => setSheet(null)} onSelect={(n) => setDriver(d.drivers.find((x) => x.name === n)?.employeeId ?? null)} />
      <OptionSheet
        visible={sheet === 'status'}
        title="Status"
        options={Object.values(FINE_STATUS_LABEL)}
        value={FINE_STATUS_LABEL[status]}
        onClose={() => setSheet(null)}
        onSelect={(l) => setStatus((Object.keys(FINE_STATUS_LABEL) as FineStatus[]).find((k) => FINE_STATUS_LABEL[k] === l)!)}
      />
      <ConfirmDialog
        visible={confirm}
        message="Delete this fine?"
        confirmLabel="Delete"
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          setConfirm(false);
          const err = await deleteFine(id);
          if (err) return setMessage({ text: err, tone: 'error' });
          router.replace('/delivery/tolls' as Href);
        }}
      />
    </OwnerScreen>
  );
}

export function TollAddScreen() {
  const d = useDelivery();
  const me = useCurrentEmployee();
  const now = localParts(new Date().toISOString());
  const [day, setDay] = useState(now.date);
  const [time, setTime] = useState(now.time);
  const [road, setRoad] = useState('');
  const [amount, setAmount] = useState('');
  const [driver, setDriver] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const back = (me ? '/delivery/fuel-tolls' : '/delivery/tolls') as Href;

  async function save() {
    const amt = numOrNull(amount);
    if (!amt || amt <= 0) return setError('Enter the toll amount.');
    const a = driver ? currentAgreement(d.agreements, driver) : null;
    const res = await addTolls([
      {
        employeeId: driver,
        vanId: d.shifts.find((s) => s.employeeId === (me?.id ?? driver) && !s.endedAt)?.vanId ?? null,
        direction: me ? 'reimburse_driver' : 'charge_driver',
        tripAt: toTimestamp(day, time),
        road,
        amount: amt,
        tagOrPlate: '',
        reference: me ? '' : `manual:${Date.now()}`,
        source: me ? 'driver' : 'manual',
        settlement: me ? 'reimburse' : a?.tollsPaidBy === 'driver' ? 'deduct' : 'business',
      },
    ]);
    if (res.error) return setError(res.error);
    goBack(back);
  }

  return (
    <OwnerScreen>
      <Stack.Screen options={{ headerShown: false }} />
      <PageHeader title={me ? 'Claim a toll' : 'Add a toll'} subtitle={me ? 'A work toll you paid on your own tag.' : undefined} onBack={() => goBack(back)} />
      <Message text={error} />
      <Card>
        <View style={st.row}>
          <View style={st.flex}>
            <DateField label="Date" value={fromDayKey(day)} onChange={(x) => setDay(dayKey(x))} />
          </View>
          <View style={st.flex}>
            <TimeField label="Time" value={time} onChange={setTime} />
          </View>
        </View>
        <FormField label="Road">
          <TextField value={road} onChangeText={setRoad} placeholder="e.g. Gateway Motorway" maxLength={120} accessibilityLabel="Road" />
        </FormField>
        <FormField label="Amount ($)">
          <TextField value={amount} onChangeText={setAmount} keyboardType="decimal-pad" accessibilityLabel="Amount" />
        </FormField>
        {!me ? <ListRow first icon={DlIcons.person} title={d.drivers.find((x) => x.employeeId === driver)?.name ?? 'No driver'} detail="Who was driving" onPress={() => setSheet(true)} /> : null}
      </Card>
      <Button label="Save" onPress={save} disabled={d.sample} />
      <OptionSheet visible={sheet} title="Who was driving?" options={['No driver', ...d.drivers.map((x) => x.name)]} value={null} onClose={() => setSheet(false)} onSelect={(n) => setDriver(d.drivers.find((x) => x.name === n)?.employeeId ?? null)} />
    </OwnerScreen>
  );
}

export function DriverFuelTollsScreen() {
  const d = useDelivery();
  const me = useCurrentEmployee();
  const myId = me?.id ?? '';
  const fills = d.fuelFills.filter((f) => f.employeeId === myId);
  const cards = d.fuelCards.filter((c) => c.employeeId === myId);
  const tolls = d.tolls.filter((t) => t.employeeId === myId);
  const fines = d.fines.filter((f) => f.employeeId === myId);
  const mine = tollTotals(d).get(myId);
  const a = currentAgreement(d.agreements, myId);

  return (
    <OwnerScreen>
      <PageHeader title="Fuel & tolls" />
      <View style={st.buttons}>
        <View style={st.flex}>
          <Button fill label="Add fill-up" icon={DlIcons.camera} onPress={() => router.push('/delivery/fuel-add' as Href)} />
        </View>
        <View style={st.flex}>
          <Button fill variant="secondary" label="Claim a toll" icon={DlIcons.toll} onPress={() => router.push('/delivery/toll-add' as Href)} />
        </View>
      </View>
      {a ? <Text style={st.small}>Your agreement: fuel paid by {a.fuelPaidBy === 'business' ? 'the business' : 'you'}, tolls by {a.tollsPaidBy === 'business' ? 'the business' : 'you'}, fines by {a.finesPaidBy === 'business' ? 'the business' : 'you'}.</Text> : null}
      {mine ? (
        <Card>
          <Text style={st.title}>{mine.owes - mine.owed >= 0 ? `You owe ${money(mine.owes - mine.owed)} in tolls` : `You’re owed ${money(mine.owed - mine.owes)} in tolls`}</Text>
          <Text style={st.muted}>{me?.employmentType === 'Contractor' ? 'It goes on your next weekly invoice.' : 'Your employer settles it with you.'}</Text>
        </Card>
      ) : null}
      <Card title="My fuel cards" icon={DlIcons.fuel}>
        {cards.length ? cards.map((c) => <Text key={c.id} style={st.body}>{`${c.provider || 'Fuel card'} •••• ${c.last4}${c.dailyLimit ? ` · limit ${money(c.dailyLimit)}/day` : ''}`}</Text>) : <Text style={st.muted}>No fuel card.</Text>}
        <Button variant="secondary" label="Add a fuel card" onPress={() => router.push('/delivery/fuel-card-add' as Href)} />
      </Card>
      <Section title="Fill-ups" />
      <Card>
        {fills.length === 0 ? (
          <Text style={st.muted}>No fill-ups yet.</Text>
        ) : (
          <View>
            {fills.slice(0, 30).map((f, i) => (
              <ListRow key={f.id} first={i === 0} icon={DlIcons.fuel} title={`${money(f.amount)}${f.litres ? ` · ${f.litres} L` : ''}`} detail={`${when(f.filledAt)} · ${f.station || 'Fuel'}${f.paidWith === 'driver' ? ' · you paid' : ''}`} />
            ))}
          </View>
        )}
      </Card>
      <Section title="Tolls" />
      <Card>
        {tolls.length === 0 ? (
          <Text style={st.muted}>No tolls.</Text>
        ) : (
          <View>
            {tolls.slice(0, 30).map((t, i) => (
              <ListRow
                key={t.id}
                first={i === 0}
                icon={DlIcons.toll}
                title={`${money(t.amount)} · ${t.road || 'Toll'}`}
                detail={`${when(t.tripAt)} · ${t.direction === 'reimburse_driver' ? 'you paid (claim)' : t.settlement === 'business' ? 'business pays' : 'charged to you'}`}
                right={t.status === 'settled' ? <Tag text="Settled" tone="success" /> : undefined}
              />
            ))}
          </View>
        )}
      </Card>
      {fines.length ? (
        <>
          <Section title="Fines" />
          <Card>
            <View>
              {fines.map((f, i) => (
                <ListRow key={f.id} first={i === 0} icon={DlIcons.doc} title={`${FINE_KIND_LABEL[f.kind]} · ${money(f.amount)}`} detail={`${when(f.offenceAt)} · ${f.location || ''} · ${f.paidBy === 'driver' ? 'you pay' : 'business pays'}`} right={<Tag text={FINE_STATUS_LABEL[f.status]} />} />
              ))}
            </View>
          </Card>
        </>
      ) : null}
    </OwnerScreen>
  );
}
