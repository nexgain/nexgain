// NexGain E-commerce: Team (More › Team access & performance).
//   Access: each team member's role (Packer, Customer Service, Warehouse,
//     Marketing, Manager) and permissions; Profit & money is off unless you
//     turn it on (the database enforces it).
//   Performance: orders packed, time to pack, scan accuracy, customer
//     replies, tasks done and hours, per person.
//   Overseas invoices: contractors who bill in other currencies (per hour, per
//     job or fixed), converted to AUD; added to Expenses when paid.
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Switch, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Badge, Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C } from '@/constants/theme';
import { useEmployees } from '@/data/employees';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';

import { Chips, InfoRow, NumberField, PickField } from '../components/ec-form';
import { ecStyles as s, Pills } from '../components/ec-ui';
import { dayKey, periodRange, PERIOD_LABEL, type Period } from '../data/reports';
import {
  accuracy,
  applyRole,
  billAud,
  contractorBills,
  DEFAULT_PERMISSIONS,
  fxToAud,
  loadPerformance,
  loadTeamPermissions,
  packRate,
  payContractorBill,
  PERMISSION_LIST,
  ROLE_LABEL,
  savePermissions,
  togglePermission,
  type ContractorBill,
  type Permissions,
  type Role,
  type StaffPerformance,
} from '../data/team';

type Tab = 'access' | 'performance' | 'invoices';
const TABS: { id: Tab; label: string }[] = [
  { id: 'access', label: 'Access' },
  { id: 'performance', label: 'Performance' },
  { id: 'invoices', label: 'Overseas invoices' },
];

export function EcommerceStaffScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === params.tab) ? (params.tab as Tab) : 'access');
  return (
    <OwnerScreen>
      <PageHeader title="Team" subtitle="Who can do what, and how it’s going." onBack={() => goBack('/ecommerce/menu' as never)} />
      <Pills options={TABS} value={tab} onChange={setTab} />
      {tab === 'access' ? <Access /> : null}
      {tab === 'performance' ? <Performance /> : null}
      {tab === 'invoices' ? <Invoices /> : null}
    </OwnerScreen>
  );
}

function Access() {
  const employees = useEmployees();
  const [perms, setPerms] = useState<Map<string, Permissions> | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(() => {
    loadTeamPermissions().then(setPerms);
  }, []);
  useFocusEffect(reload);
  const save = async (id: string, p: Permissions) => {
    setPerms((m) => new Map(m ?? []).set(id, p));
    const e = await savePermissions(id, p);
    setMsg(e);
  };
  if (!perms) return <ActivityIndicator color={C.accent} />;
  return (
    <>
      <Text style={s.muted}>Team members only see the tabs they’re allowed: Packing, Stock, Customer Inbox, Tasks, Schedule and Pay. Profit & money stays off unless you turn it on.</Text>
      {employees.length === 0 ? (
        <Card>
          <Text style={s.muted}>No team members yet. Invite them in More › Employees.</Text>
          <Button label="Employees" variant="secondary" onPress={() => router.navigate('/employees' as never)} />
        </Card>
      ) : null}
      {employees.map((e) => {
        const p = perms.get(e.id) ?? DEFAULT_PERMISSIONS;
        const on = PERMISSION_LIST.filter((x) => p[x.id]).map((x) => x.label);
        return (
          <Card key={e.id}>
            <Pressable onPress={() => setOpen(open === e.id ? null : e.id)} accessibilityRole="button" style={s.row}>
              <View style={s.flex}>
                <Text style={s.title}>
                  {e.firstName} {e.lastName}
                </Text>
                <Text style={s.small}>{on.join(', ') || 'No access yet'}</Text>
              </View>
              <Badge label={ROLE_LABEL[p.role]} tone={p.view_money ? 'warning' : 'info'} />
            </Pressable>
            {open === e.id ? (
              <>
                <Chips options={(Object.keys(ROLE_LABEL) as Role[]).map((id) => ({ id, label: ROLE_LABEL[id] }))} value={p.role} onChange={(role) => save(e.id, applyRole(p, role as Role))} />
                {PERMISSION_LIST.map((x) => (
                  <View key={x.id} style={[s.row, { paddingVertical: 4 }]}>
                    <View style={s.flex}>
                      <Text style={[s.body, x.id === 'view_money' && s.warn]}>{x.label}</Text>
                      <Text style={s.small}>{x.detail}</Text>
                    </View>
                    <Switch value={p[x.id]} onValueChange={() => save(e.id, togglePermission(p, x.id))} accessibilityLabel={`${x.label} for ${e.firstName}`} />
                  </View>
                ))}
              </>
            ) : null}
          </Card>
        );
      })}
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
    </>
  );
}

function Performance() {
  const [period, setPeriod] = useState<Period>('30d');
  const [rows, setRows] = useState<StaffPerformance[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const r = periodRange(period);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      loadPerformance(r.from, r.to).then((x) => {
        if (!live) return;
        if ('error' in x) setError(x.error);
        else {
          setError(null);
          setRows(x);
        }
      });
      return () => {
        live = false;
      };
    }, [r.from, r.to]),
  );
  return (
    <>
      <Pills options={(['week', 'month', '30d', '90d'] as Period[]).map((id) => ({ id, label: PERIOD_LABEL[id] }))} value={period} onChange={setPeriod} />
      {error ? <Text style={s.danger}>{error}</Text> : null}
      {!rows && !error ? <ActivityIndicator color={C.accent} /> : null}
      {rows && rows.length === 0 ? <Text style={s.muted}>No team members yet.</Text> : null}
      {(rows ?? []).map((p) => (
        <Card key={p.employeeId} title={p.name}>
          <InfoRow label="Orders packed" value={String(p.ordersPacked)} />
          <InfoRow label="Average time to pack" value={p.avgMinutesToPack == null ? '—' : `${p.avgMinutesToPack} min`} />
          <InfoRow label="Orders packed per hour worked" value={packRate(p) == null ? '—' : String(packRate(p))} />
          <InfoRow label="Scan accuracy" value={accuracy(p) == null ? '—' : `${accuracy(p)}% (${p.wrongScans} wrong scan${p.wrongScans === 1 ? '' : 's'})`} tone={accuracy(p) != null && accuracy(p)! < 95 ? 'warn' : undefined} />
          <InfoRow label="Customer replies" value={String(p.replies)} />
          <InfoRow label="Tasks done" value={String(p.tasksDone)} />
          <InfoRow label="Hours (clocked in)" value={String(p.hours)} />
        </Card>
      ))}
    </>
  );
}

const CURRENCIES = ['USD', 'GBP', 'EUR', 'NZD', 'CAD', 'SGD', 'PHP', 'INR', 'IDR', 'CNY', 'JPY', 'AUD'];

function Invoices() {
  const employees = useEmployees();
  const [list, setList] = useState<ContractorBill[] | null>(null);
  const [edit, setEdit] = useState<ContractorBill | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(() => {
    contractorBills.load().then(setList);
  }, []);
  useFocusEffect(reload);
  const today = dayKey(new Date());
  const unpaid = (list ?? []).filter((b) => !b.paidAt);
  const getRate = async (currency: string, b: ContractorBill) => {
    const fx = await fxToAud(currency);
    setEdit({ ...b, currency, fxRate: fx ?? b.fxRate });
    if (fx == null) setMsg('Couldn’t get today’s rate: type it in.');
  };
  return (
    <>
      <InfoRow label={`Unpaid (${unpaid.length})`} value={formatMoney(unpaid.reduce((t, b) => t + billAud(b), 0))} strong />
      {edit ? (
        <Card title={edit.id ? edit.contractorName : 'New overseas invoice'}>
          <PickField
            label="Contractor (in your team)"
            value={edit.employeeId}
            options={employees.map((e) => ({ id: e.id, label: `${e.firstName} ${e.lastName}` }))}
            onChange={(employeeId) => {
              const e = employees.find((x) => x.id === employeeId);
              setEdit({ ...edit, employeeId, contractorName: e ? `${e.firstName} ${e.lastName}` : edit.contractorName });
            }}
            allowNone="Someone not in the app"
          />
          <FormField label="Name">
            <TextField value={edit.contractorName} onChangeText={(contractorName) => setEdit({ ...edit, contractorName })} accessibilityLabel="Contractor name" />
          </FormField>
          <FormField label="Their invoice number">
            <TextField value={edit.invoiceNumber} onChangeText={(invoiceNumber) => setEdit({ ...edit, invoiceNumber })} accessibilityLabel="Invoice number" />
          </FormField>
          <FormField label="What for">
            <TextField value={edit.description} onChangeText={(description) => setEdit({ ...edit, description })} accessibilityLabel="Description" />
          </FormField>
          <Chips
            options={[
              { id: 'hour', label: 'Per hour' },
              { id: 'job', label: 'Per job' },
              { id: 'fixed', label: 'Fixed amount' },
            ]}
            value={edit.payBasis}
            onChange={(payBasis) => setEdit({ ...edit, payBasis: payBasis as ContractorBill['payBasis'], quantity: payBasis === 'fixed' ? 1 : edit.quantity })}
          />
          {edit.payBasis !== 'fixed' ? <NumberField label={edit.payBasis === 'hour' ? 'Hours' : 'Jobs'} value={edit.quantity} onChange={(n) => setEdit({ ...edit, quantity: n ?? 1 })} /> : null}
          <NumberField label={edit.payBasis === 'hour' ? 'Rate per hour' : edit.payBasis === 'job' ? 'Rate per job' : 'Amount'} value={edit.rate} onChange={(n) => setEdit({ ...edit, rate: n ?? 0 })} />
          <Chips options={CURRENCIES.map((id) => ({ id, label: id }))} value={edit.currency} onChange={(c) => getRate(c, edit)} />
          <NumberField label={`1 ${edit.currency} = ? AUD`} value={edit.fxRate} onChange={(n) => setEdit({ ...edit, fxRate: n ?? 1 })} hint="Filled in with today’s rate (European Central Bank). Change it to your bank’s rate if you like." />
          <InfoRow label={`${edit.currency} ${(edit.quantity * edit.rate).toFixed(2)} =`} value={`${formatMoney(billAud(edit))} AUD`} strong />
          <FormField label="Due (YYYY-MM-DD, optional)">
            <TextField value={edit.dueDate ?? ''} onChangeText={(t) => setEdit({ ...edit, dueDate: t || null })} accessibilityLabel="Due date" />
          </FormField>
          <Button
            label="Save"
            onPress={async () => {
              if (!edit.contractorName.trim() || !(edit.rate > 0)) return setMsg('Enter the name and amount.');
              const r = await contractorBills.save(edit);
              if ('error' in r) return setMsg(r.error);
              setEdit(null);
              setMsg(null);
              reload();
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </Card>
      ) : (
        <Button
          label="Add an overseas invoice"
          onPress={() => {
            const b: ContractorBill = { id: null, employeeId: null, contractorName: '', invoiceNumber: '', description: '', payBasis: 'hour', quantity: 1, rate: 0, currency: 'USD', fxRate: 1, invoiceDate: today, dueDate: null, paidAt: null };
            setEdit(b);
            getRate('USD', b);
          }}
        />
      )}
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
      {list === null ? <ActivityIndicator color={C.accent} /> : null}
      {(list ?? []).map((b) => (
        <Card key={b.id}>
          <Pressable onPress={() => !b.paidAt && setEdit(b)} accessibilityRole="button" style={s.row}>
            <View style={s.flex}>
              <Text style={s.title}>
                {b.contractorName}
                {b.invoiceNumber ? ` · ${b.invoiceNumber}` : ''}
              </Text>
              <Text style={s.small}>
                {b.currency} {(b.quantity * b.rate).toFixed(2)} ({b.payBasis === 'fixed' ? 'fixed' : `${b.quantity} ${b.payBasis}${b.quantity === 1 ? '' : 's'} × ${b.rate}`}) at {b.fxRate}
                {b.dueDate ? ` · due ${b.dueDate}` : ''}
              </Text>
            </View>
            <Text style={s.title}>{formatMoney(billAud(b))}</Text>
          </Pressable>
          {b.paidAt ? (
            <Badge label={`Paid ${b.paidAt.slice(0, 10)} · in Expenses`} tone="success" />
          ) : (
            <Button
              label="Mark paid (adds it to Expenses)"
              variant="secondary"
              onPress={async () => {
                const e = await payContractorBill(b);
                setMsg(e);
                reload();
              }}
            />
          )}
        </Card>
      ))}
      <Text style={s.small}>Australian contractors send their invoices in the app (More › Contractor Invoices). Assign work to anyone in Tasks & SOPs.</Text>
    </>
  );
}
