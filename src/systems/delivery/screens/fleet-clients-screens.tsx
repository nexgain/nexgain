// NexGain Delivery & Logistics, owner:
//   FleetScreen (/delivery/fleet): every van, rego and service reminders (from
//     the dates and km), the latest pre-start checks, and drivers' licences.
//   ClientsScreen (/delivery/clients): who you deliver for and their rates
//     (per drop and per failed attempt), with their drops and revenue this month.
import { useState } from 'react';
import { router, type Href } from 'expo-router';
import { Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Button, Card, EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { localParts, todayKey } from '@/data/business-time';

import { AddButton, DlIcons, dlStyles as st, ListRow, Message, SampleBanner, Section, Tag } from '../components/dl-ui';
import { fleetAlerts } from '../data/alerts';
import { deleteClient, saveClient, useDelivery } from '../data/delivery';
import { money, numOrNull, shortDay } from '../data/numbers';
import type { Client } from '../data/types';

export function FleetScreen() {
  const d = useDelivery();
  const today = todayKey();
  const alerts = fleetAlerts(d, today);
  return (
    <OwnerScreen>
      <PageHeader title="Fleet" subtitle="Vans, rego, servicing and licences." onBack={() => goBack('/delivery/menu' as Href)} right={<AddButton label="Add van" onPress={() => router.push('/delivery/van/new' as Href)} />} />
      {d.sample ? <SampleBanner /> : null}
      {alerts.length ? (
        <Card title="Reminders" icon={DlIcons.warn}>
          <View>
            {alerts.map((a, i) => (
              <ListRow key={a.id} first={i === 0} icon={DlIcons.warn} tone={a.severity === 'high' ? 'danger' : 'warn'} title={a.title} detail={a.detail} onPress={a.href ? () => router.push(a.href as Href) : undefined} />
            ))}
          </View>
        </Card>
      ) : null}
      <Section title={`Vans (${d.vans.length})`} />
      <Card>
        {d.vans.length === 0 ? (
          <EmptyState icon={DlIcons.truck} message="No vans yet." />
        ) : (
          <View>
            {d.vans.map((v, i) => {
              const check = d.checks.find((c) => c.vanId === v.id);
              return (
                <ListRow
                  key={v.id}
                  first={i === 0}
                  icon={DlIcons.truck}
                  title={`${v.name}${v.rego ? ` · ${v.rego}` : ''}`}
                  detail={[v.makeModel, v.regoExpiry && `rego ${shortDay(v.regoExpiry)}`, v.serviceDueOn && `service ${shortDay(v.serviceDueOn)}`, v.odometerKm && `${v.odometerKm.toLocaleString()} km`, check && `last check ${shortDay(localParts(check.createdAt).date)}${check.allOk ? ' OK' : ' (problem)'}`].filter(Boolean).join(' · ')}
                  right={!v.active ? <Tag text="Off the road" /> : check && !check.allOk ? <Tag text="Check failed" tone="danger" /> : undefined}
                  onPress={() => router.push(`/delivery/van/${v.id}` as Href)}
                />
              );
            })}
          </View>
        )}
      </Card>
      <Section title="Pre-start checks" />
      <Card>
        {d.checks.length === 0 ? (
          <Text style={st.muted}>Drivers do a pre-start check each time they clock in.</Text>
        ) : (
          <View>
            {d.checks.slice(0, 20).map((c, i) => (
              <ListRow
                key={c.id}
                first={i === 0}
                icon={c.allOk ? DlIcons.check : DlIcons.warn}
                tone={c.allOk ? undefined : 'danger'}
                title={`${d.vans.find((v) => v.id === c.vanId)?.name ?? 'Van'} · ${d.drivers.find((x) => x.employeeId === c.employeeId)?.name ?? 'Driver'}`}
                detail={`${shortDay(localParts(c.createdAt).date)} ${localParts(c.createdAt).time} · ${c.allOk ? 'all OK' : c.items.filter((x) => !x.ok).map((x) => `${x.label}: ${x.note}`).join(', ')}${c.odometerKm ? ` · ${c.odometerKm.toLocaleString()} km` : ''}`}
              />
            ))}
          </View>
        )}
      </Card>
      <Section title="Licences" />
      <Card>
        <View>
          {d.drivers.map((x, i) => (
            <ListRow key={x.employeeId} first={i === 0} icon={DlIcons.person} title={x.name} detail={x.licenceExpiry ? `Licence ${x.licenceNumber || ''} ${x.licenceClass ? `(${x.licenceClass})` : ''} · expires ${shortDay(x.licenceExpiry)}` : 'No licence details yet'} onPress={() => router.push(`/delivery/driver/${x.employeeId}` as Href)} />
          ))}
        </View>
      </Card>
    </OwnerScreen>
  );
}

type Draft = Omit<Client, 'id' | 'ratePerDrop' | 'ratePerFailed'> & { id?: string; ratePerDrop: string; ratePerFailed: string };
const BLANK: Draft = { name: '', contactName: '', phone: '', email: '', ratePerDrop: '', ratePerFailed: '', notes: '', active: true };

export function ClientsScreen() {
  const d = useDelivery();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [remove, setRemove] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const month = todayKey().slice(0, 7);

  async function save() {
    if (!draft) return;
    const err = await saveClient({ ...draft, ratePerDrop: numOrNull(draft.ratePerDrop) ?? 0, ratePerFailed: numOrNull(draft.ratePerFailed) ?? 0 });
    setMessage(err ? { text: err, tone: 'error' } : { text: 'Client saved.', tone: 'ok' });
    if (!err) setDraft(null);
  }

  return (
    <OwnerScreen>
      <PageHeader title="Clients & rates" subtitle="Who you deliver for, and what they pay." onBack={() => goBack('/delivery/menu' as Href)} right={<AddButton label="Add" onPress={() => setDraft(BLANK)} />} />
      {d.sample ? <SampleBanner /> : null}
      <Message text={message?.text ?? null} tone={message?.tone} />
      {draft ? (
        <Card title={draft.id ? 'Edit client' : 'New client'}>
          <FormField label="Name">
            <TextField value={draft.name} onChangeText={(name) => setDraft({ ...draft, name })} maxLength={100} accessibilityLabel="Client name" />
          </FormField>
          <View style={st.row}>
            <View style={st.flex}>
              <FormField label="Rate per drop ($)">
                <TextField value={draft.ratePerDrop} onChangeText={(ratePerDrop) => setDraft({ ...draft, ratePerDrop })} keyboardType="decimal-pad" placeholder="ex GST" accessibilityLabel="Rate per drop" />
              </FormField>
            </View>
            <View style={st.flex}>
              <FormField label="Per failed attempt ($)">
                <TextField value={draft.ratePerFailed} onChangeText={(ratePerFailed) => setDraft({ ...draft, ratePerFailed })} keyboardType="decimal-pad" placeholder="0 if none" accessibilityLabel="Rate per failed attempt" />
              </FormField>
            </View>
          </View>
          <FormField label="Contact">
            <TextField value={draft.contactName} onChangeText={(contactName) => setDraft({ ...draft, contactName })} placeholder="Name" accessibilityLabel="Contact name" />
          </FormField>
          <TextField value={draft.phone} onChangeText={(phone) => setDraft({ ...draft, phone })} placeholder="Phone" keyboardType="phone-pad" accessibilityLabel="Phone" />
          <TextField value={draft.email} onChangeText={(email) => setDraft({ ...draft, email })} placeholder="Email" keyboardType="email-address" autoCapitalize="none" accessibilityLabel="Email" />
          <FormField label="Notes">
            <TextField value={draft.notes} onChangeText={(notes) => setDraft({ ...draft, notes })} multiline maxLength={500} accessibilityLabel="Notes" />
          </FormField>
          <SwitchRow label="Active client" value={draft.active} onChange={(active) => setDraft({ ...draft, active })} />
          <View style={st.buttons}>
            <View style={st.flex}>
              <Button fill variant="secondary" label="Cancel" onPress={() => setDraft(null)} />
            </View>
            <View style={st.flex}>
              <Button fill label="Save" onPress={save} disabled={d.sample} />
            </View>
          </View>
          {draft.id ? <Button variant="secondary" label="Delete client" onPress={() => setRemove(draft.id!)} disabled={d.sample} /> : null}
        </Card>
      ) : null}
      <Card>
        {d.clients.length === 0 ? (
          <EmptyState icon={DlIcons.doc} message="No clients yet. Add who you deliver for and their rate per drop, so Home can show revenue and profit." />
        ) : (
          <View>
            {d.clients.map((c, i) => {
              const drops = d.parcels.filter((p) => p.clientId === c.id && p.status === 'delivered' && p.deliveredAt && localParts(p.deliveredAt).date.startsWith(month)).length;
              return (
                <ListRow
                  key={c.id}
                  first={i === 0}
                  icon={DlIcons.doc}
                  title={c.name}
                  detail={`${money(c.ratePerDrop)}/drop${c.ratePerFailed ? ` · ${money(c.ratePerFailed)}/failed` : ''} · ${drops} drops this month · ${money(drops * c.ratePerDrop)}`}
                  right={!c.active ? <Tag text="Inactive" /> : undefined}
                  onPress={() => setDraft({ ...c, ratePerDrop: String(c.ratePerDrop), ratePerFailed: String(c.ratePerFailed) })}
                />
              );
            })}
          </View>
        )}
      </Card>
      <ConfirmDialog
        visible={!!remove}
        message="Delete this client? Their parcels are kept but won’t count towards revenue."
        confirmLabel="Delete"
        onCancel={() => setRemove(null)}
        onConfirm={async () => {
          const id = remove!;
          setRemove(null);
          const err = await deleteClient(id);
          setMessage(err ? { text: err, tone: 'error' } : { text: 'Client deleted.', tone: 'ok' });
          if (!err) setDraft(null);
        }}
      />
    </OwnerScreen>
  );
}
