// NexGain Delivery & Logistics, owner: Timesheets (/delivery/timesheets).
// Every driver's shifts for a week: start, finish, breaks, hours. Flags:
// "Missed clock-out" (still clocked in after the limit in Settings), "Edited".
// Approve one, or every finished shift at once. Employee hours go to Payroll
// (the shared payroll reads them); subcontractor hours are records only.
import { useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Text, View } from 'react-native';

import { Button, Card, EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { addDaysKey, localParts, todayKey } from '@/data/business-time';

import { AddButton, DlIcons, dlStyles as st, ListRow, Message, Pills, SampleBanner, Section, Tag } from '../components/dl-ui';
import { approveShifts, useDelivery } from '../data/delivery';
import { shortDay } from '../data/numbers';
import { breakMinutes, hoursText, isMissedClockOut, weekStartKey, workedMinutes } from '../data/shift-logic';

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });

export function TimesheetsScreen() {
  const params = useLocalSearchParams<{ driver?: string }>();
  const d = useDelivery();
  const [week, setWeek] = useState(() => weekStartKey(todayKey()));
  const [who, setWho] = useState<string>(params.driver ?? 'all');
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const end = addDaysKey(week, 7);
  const name = (id: string) => d.drivers.find((x) => x.employeeId === id)?.name ?? 'Driver';
  const kind = (id: string) => d.drivers.find((x) => x.employeeId === id)?.kind ?? 'employee';
  const shifts = d.shifts
    .filter((s) => {
      const day = localParts(s.startedAt).date;
      return day >= week && day < end && (who === 'all' || s.employeeId === who);
    })
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const missed = d.shifts.filter((s) => isMissedClockOut(s, d.settings.maxShiftHours));
  const pending = shifts.filter((s) => s.status === 'pending');
  const totals = new Map<string, number>();
  for (const s of shifts) totals.set(s.employeeId, (totals.get(s.employeeId) ?? 0) + workedMinutes(s));

  return (
    <OwnerScreen>
      <PageHeader
        title="Timesheets"
        subtitle={`${shortDay(week)} – ${shortDay(addDaysKey(week, 6))}`}
        onBack={() => goBack('/delivery/menu' as Href)}
        right={<AddButton label="Add" onPress={() => router.push({ pathname: '/delivery/timesheet/[id]', params: { id: 'new', driver: who === 'all' ? '' : who } } as Href)} />}
      />
      {d.sample ? <SampleBanner /> : null}
      <Message text={message?.text ?? null} tone={message?.tone} />
      <View style={st.buttons}>
        <View style={st.flex}>
          <Button fill variant="secondary" label="‹ Week before" onPress={() => setWeek(addDaysKey(week, -7))} />
        </View>
        <View style={st.flex}>
          <Button fill variant="secondary" label="Next week ›" onPress={() => setWeek(addDaysKey(week, 7))} disabled={week >= weekStartKey(todayKey())} />
        </View>
      </View>
      <Pills options={[{ id: 'all', label: 'Everyone' }, ...d.drivers.map((x) => ({ id: x.employeeId, label: x.name }))]} value={who} onChange={setWho} />

      {missed.length ? (
        <Card title="Missed clock-outs" icon={DlIcons.warn}>
          <View>
            {missed.map((s, i) => (
              <ListRow
                key={s.id}
                first={i === 0}
                tone="danger"
                icon={DlIcons.warn}
                title={`${name(s.employeeId)} is still clocked in`}
                detail={`Since ${shortDay(localParts(s.startedAt).date)} ${time(s.startedAt)}. Set the real finish time before payroll.`}
                onPress={() => router.push({ pathname: '/delivery/timesheet/[id]', params: { id: s.id } } as Href)}
              />
            ))}
          </View>
        </Card>
      ) : null}

      {totals.size ? (
        <Card title="Hours this week" icon={DlIcons.clock}>
          {[...totals].map(([id, mins]) => (
            <Text key={id} style={st.body}>
              {name(id)}: {hoursText(mins)} {kind(id) === 'subcontractor' ? '(subcontractor: records only)' : '(to payroll)'}
            </Text>
          ))}
        </Card>
      ) : null}

      <Section
        title={`Shifts (${shifts.length})`}
        right={
          pending.length ? (
            <Button
              label={`Approve ${pending.length}`}
              onPress={async () => {
                const err = await approveShifts(pending.map((s) => s.id));
                setMessage(err ? { text: err, tone: 'error' } : { text: `${pending.length} shift${pending.length === 1 ? '' : 's'} approved.`, tone: 'ok' });
              }}
            />
          ) : undefined
        }
      />
      <Card>
        {shifts.length === 0 ? (
          <EmptyState icon={DlIcons.clock} message="No shifts this week." />
        ) : (
          <View>
            {shifts.map((s, i) => {
              const miss = isMissedClockOut(s, d.settings.maxShiftHours);
              const br = breakMinutes(s);
              return (
                <ListRow
                  key={s.id}
                  first={i === 0}
                  title={`${name(s.employeeId)} · ${shortDay(localParts(s.startedAt).date)}`}
                  detail={`${time(s.startedAt)} – ${s.endedAt ? time(s.endedAt) : 'still on'} · ${hoursText(workedMinutes(s))} worked${br ? ` · ${br}m breaks` : ''}${s.ownerEdited ? ' · edited' : ''}${s.startLat !== null ? ' · GPS ✓' : ''}`}
                  right={
                    miss ? <Tag text="Missed clock-out" tone="danger" /> : s.status === 'open' ? <Tag text="On shift" tone="info" /> : s.status === 'pending' ? <Tag text="To approve" tone="warning" /> : <Tag text="Approved" tone="success" />
                  }
                  onPress={() => router.push({ pathname: '/delivery/timesheet/[id]', params: { id: s.id } } as Href)}
                />
              );
            })}
          </View>
        )}
      </Card>
      <Text style={st.small}>Employee hours (minus breaks) are paid in Payroll with super and STP. Subcontractors are paid by their weekly invoice, so their hours are just a record.</Text>
      <Button variant="secondary" label="Go to Payroll" icon={DlIcons.money} onPress={() => router.push('/delivery/payroll' as Href)} />
    </OwnerScreen>
  );
}
