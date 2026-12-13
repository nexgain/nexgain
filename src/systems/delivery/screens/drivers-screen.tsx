// NexGain Delivery & Logistics, owner: Drivers & vans (a tab).
//   Filter: All / Employees / Subbies. Invite opens the personal invite (or
//   share the business code from More).
//   Each driver: who they are, employee or subcontractor, their van, their pay
//   and whether they've accepted their pay agreement, and if they're on shift.
//   Vans below, with who's driving each one.
// Employee drivers also appear on the shared Employees list (payroll), and
// subcontractors on Contractors (shown as "Subcontractors" here).
import { useState } from 'react';
import { router, type Href } from 'expo-router';
import { Text, View } from 'react-native';

import { Card, EmptyState, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { todayKey } from '@/data/business-time';

import { AddButton, DlIcons, dlStyles as st, ListRow, Pills, SampleBanner, Section, Tag } from '../components/dl-ui';
import { useDelivery } from '../data/delivery';
import { latestAgreement, payShort } from '../data/pay-logic';
import { myStops } from '../data/stats';
import type { DriverKind } from '../data/types';

type Filter = 'all' | DriverKind;

export function DriversScreen() {
  const d = useDelivery();
  const [filter, setFilter] = useState<Filter>('all');
  const today = todayKey();
  const list = d.drivers.filter((x) => filter === 'all' || x.kind === filter);
  const vanName = (id: string | null) => d.vans.find((v) => v.id === id)?.name ?? null;
  const onShift = new Set(d.shifts.filter((s) => !s.endedAt).map((s) => s.employeeId));
  const count = (k: DriverKind) => d.drivers.filter((x) => x.kind === k).length;

  return (
    <OwnerScreen>
      <PageHeader
        title="Drivers & vans"
        subtitle="Pay agreements, vans and who's on today."
        right={<AddButton label="Invite" onPress={() => router.push('/delivery/employees/add' as Href)} />}
      />
      {d.sample ? <SampleBanner onSettings={() => router.push('/delivery/settings' as Href)} /> : null}
      <Pills
        options={[
          { id: 'all', label: `All (${d.drivers.length})` },
          { id: 'employee', label: `Employees (${count('employee')})` },
          { id: 'subcontractor', label: `Subbies (${count('subcontractor')})` },
        ]}
        value={filter}
        onChange={setFilter}
      />
      <Card>
        {list.length === 0 ? (
          <EmptyState
            icon={DlIcons.people}
            message={d.drivers.length === 0 ? 'No drivers yet. Tap Invite, or share your business code from More, and they join from the NexGain app.' : 'No drivers here.'}
          />
        ) : (
          <View>
            {list.map((x, i) => {
              const a = latestAgreement(d.agreements, x.employeeId);
              const stops = myStops(d, x.employeeId, today);
              const delivered = stops.filter((p) => p.status === 'delivered').length;
              const van = vanName(x.vanId);
              return (
                <ListRow
                  key={x.employeeId}
                  first={i === 0}
                  icon={x.kind === 'employee' ? DlIcons.person : DlIcons.truck}
                  title={x.name}
                  detail={[x.kind === 'employee' ? 'Employee' : 'Subcontractor', payShort(a), van ?? 'No van', onShift.has(x.employeeId) ? `On shift · ${delivered}/${stops.length} drops` : null].filter(Boolean).join(' · ')}
                  right={
                    !a ? (
                      <Tag text="Needs pay agreement" tone="warning" />
                    ) : a.status === 'sent' ? (
                      <Tag text="Waiting to accept" tone="info" />
                    ) : a.status === 'declined' ? (
                      <Tag text="Declined" tone="danger" />
                    ) : onShift.has(x.employeeId) ? (
                      <Tag text="On shift" tone="success" />
                    ) : undefined
                  }
                  onPress={() => router.push(`/delivery/driver/${x.employeeId}` as Href)}
                />
              );
            })}
          </View>
        )}
      </Card>

      <Section title="Vans" right={<AddButton label="Add van" onPress={() => router.push('/delivery/van/new' as Href)} />} />
      <Card>
        {d.vans.length === 0 ? (
          <EmptyState icon={DlIcons.truck} message="No vans yet. Add your vans, then give each driver one." />
        ) : (
          <View>
            {d.vans.map((v, i) => {
              const drivers = d.drivers.filter((x) => x.vanId === v.id).map((x) => x.name);
              return (
                <ListRow
                  key={v.id}
                  first={i === 0}
                  icon={DlIcons.truck}
                  title={`${v.name}${v.rego ? ` · ${v.rego}` : ''}`}
                  detail={[v.makeModel, drivers.length ? drivers.join(', ') : 'No driver'].filter(Boolean).join(' · ')}
                  right={!v.active ? <Tag text="Off the road" /> : undefined}
                  onPress={() => router.push(`/delivery/van/${v.id}` as Href)}
                />
              );
            })}
          </View>
        )}
      </Card>
      <Text style={st.small}>Employee drivers are also on Employees (for payroll). Subcontractors are on Subcontractors, where their ABN, insurance and invoices are.</Text>
    </OwnerScreen>
  );
}
