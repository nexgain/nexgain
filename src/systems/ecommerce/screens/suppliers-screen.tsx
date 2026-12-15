// NexGain E-commerce: Suppliers & Purchase Orders (More, Products, Home's
// "Supplier deliveries due" card).
//   Suppliers:        each supplier with their scorecard (on-time %, faulty %,
//                     price rises in the last year).
//   Purchase orders:  every order with its status, total, landed cost and
//                     next payment due; "New purchase order".
//   Samples:          samples ordered / received / approved / rejected.
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Badge, Button, Card, EmptyState, goBack, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { todayKey } from '@/data/business-time';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';
import { useSuppliers } from '@/systems/retail/data/stock';

import { EcIcons, ecStyles as s, Pills } from '../components/ec-ui';
import { Chips, NumberField, PickField } from '../components/ec-form';
import {
  CURRENCIES,
  isOpenPo,
  isPoLate,
  loadPurchasing,
  loadScorecards,
  poGoodsTotal,
  poLandedTotal,
  poStatusLabel,
  saveSample,
  supplierExtra,
  usePurchasing,
  type Sample,
  type Scorecard,
} from '../data/purchasing';

type Tab = 'suppliers' | 'orders' | 'samples';

export function EcommerceSuppliersScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(params.tab === 'orders' || params.tab === 'samples' ? params.tab : 'suppliers');
  useFocusEffect(
    useCallback(() => {
      loadPurchasing().catch(() => {});
    }, []),
  );
  return (
    <OwnerScreen>
      <PageHeader
        title="Suppliers & Purchase Orders"
        subtitle="Who you buy from, what’s on order, and what it really costs."
        onBack={() => goBack('/ecommerce/menu' as never)}
        right={
          <Pressable
            onPress={() =>
              router.push(
                (tab === 'suppliers' ? { pathname: '/ecommerce/supplier/[id]', params: { id: 'new' } } : { pathname: '/ecommerce/purchase-order/[id]', params: { id: 'new' } }) as never,
              )
            }
            accessibilityRole="button"
            accessibilityLabel={tab === 'suppliers' ? 'Add supplier' : 'New purchase order'}
            style={({ pressed }) => [s.addButton, pressed && s.pressed]}>
            <Icon name={EcIcons.plus} color={C.onAccent} size={14} />
            <Text style={s.addText}>{tab === 'suppliers' ? 'Supplier' : 'PO'}</Text>
          </Pressable>
        }
      />
      <Pills
        options={[
          { id: 'suppliers', label: 'Suppliers' },
          { id: 'orders', label: 'Purchase orders' },
          { id: 'samples', label: 'Samples' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'suppliers' ? <SupplierList /> : tab === 'orders' ? <OrderList /> : <Samples />}
    </OwnerScreen>
  );
}

function SupplierList() {
  const suppliers = useSuppliers();
  const purchasing = usePurchasing();
  const [cards, setCards] = useState<Scorecard[]>([]);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      loadScorecards().then((c) => live && setCards(c));
      return () => {
        live = false;
      };
    }, []),
  );
  if (suppliers.length === 0) {
    return (
      <Card>
        <EmptyState icon={EcIcons.truck} message="No suppliers yet. Add the businesses you buy stock, materials or packaging from." />
      </Card>
    );
  }
  return (
    <View style={s.listCard}>
      {suppliers.map((sup, i) => {
        const x = supplierExtra(purchasing, sup.id);
        const card = cards.find((c) => c.supplierId === sup.id);
        const open = purchasing.orders.filter((o) => o.supplierId === sup.id && isOpenPo(o.status)).length;
        return (
          <Pressable key={sup.id} onPress={() => router.push({ pathname: '/ecommerce/supplier/[id]', params: { id: sup.id } } as never)} accessibilityRole="button" style={({ pressed }) => [styles.row, i > 0 && s.divider, pressed && s.pressed]}>
            <View style={s.flex}>
              <Text style={s.title}>{sup.name}</Text>
              <Text style={s.small}>
                {[x.country, x.currency !== 'AUD' ? x.currency : null, `${sup.leadTimeDays} days lead time`, open ? `${open} on order` : null].filter(Boolean).join(' · ')}
              </Text>
              {card && card.orders > 0 ? (
                <Text style={s.small}>
                  {card.onTimePct != null ? `On time ${card.onTimePct}%` : 'On time: not yet known'}
                  {card.faultyPct != null ? ` · Faulty ${card.faultyPct}%` : ''}
                  {card.priceRises ? ` · ${card.priceRises} price rise${card.priceRises === 1 ? '' : 's'}${card.avgRisePct ? ` (avg +${card.avgRisePct}%)` : ''}` : ''}
                </Text>
              ) : null}
            </View>
            {card?.onTimePct != null ? <Badge label={`${card.onTimePct}%`} tone={card.onTimePct >= 90 ? 'success' : card.onTimePct >= 70 ? 'warning' : 'danger'} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

function OrderList() {
  const purchasing = usePurchasing();
  const suppliers = useSuppliers();
  const [filter, setFilter] = useState<'open' | 'all' | 'draft' | 'done'>('open');
  const today = todayKey();
  const list = purchasing.orders.filter((o) =>
    filter === 'all' ? true : filter === 'open' ? isOpenPo(o.status) : filter === 'draft' ? o.status === 'draft' : o.status === 'completed' || o.status === 'cancelled',
  );
  return (
    <>
      <Chips
        options={[
          { id: 'open', label: 'On order' },
          { id: 'draft', label: 'Drafts' },
          { id: 'done', label: 'Completed' },
          { id: 'all', label: 'All' },
        ]}
        value={filter}
        onChange={setFilter}
      />
      {list.length === 0 ? (
        <Card>
          <EmptyState icon={EcIcons.purchase} message="No purchase orders here. Tap “PO” to order stock from a supplier." />
        </Card>
      ) : (
        <View style={s.listCard}>
          {list.map((o, i) => {
            const next = o.payments.find((p) => !p.paidAt);
            const late = isPoLate(o, today);
            return (
              <Pressable key={o.id} onPress={() => router.push({ pathname: '/ecommerce/purchase-order/[id]', params: { id: o.id } } as never)} accessibilityRole="button" style={({ pressed }) => [styles.row, i > 0 && s.divider, pressed && s.pressed]}>
                <View style={s.flex}>
                  <Text style={s.title}>
                    {o.number} · {suppliers.find((x) => x.id === o.supplierId)?.name ?? 'No supplier'}
                  </Text>
                  <Text style={s.small}>
                    {o.currency} {poGoodsTotal(o.lines).toFixed(2)}
                    {o.currency !== 'AUD' || o.freight + o.duty + o.otherFees + o.insurance > 0 ? ` · landed ${formatMoney(poLandedTotal(o))}` : ''}
                    {o.expectedDate ? ` · due ${o.expectedDate}` : ''}
                  </Text>
                  {next ? (
                    <Text style={[s.small, next.dueDate && next.dueDate <= today ? s.danger : null]}>
                      {next.kind === 'deposit' ? 'Deposit' : next.kind === 'balance' ? 'Balance' : 'Payment'} {o.currency} {next.amount.toFixed(2)}
                      {next.dueDate ? ` due ${next.dueDate}` : ''}
                    </Text>
                  ) : null}
                </View>
                <Badge
                  label={late && isOpenPo(o.status) ? 'Late' : poStatusLabel(o.status)}
                  tone={o.status === 'completed' ? 'success' : o.status === 'cancelled' || o.status === 'draft' ? 'neutral' : late ? 'danger' : 'info'}
                />
              </Pressable>
            );
          })}
        </View>
      )}
    </>
  );
}

function Samples() {
  const purchasing = usePurchasing();
  const suppliers = useSuppliers();
  const [edit, setEdit] = useState<(Omit<Sample, 'id'> & { id: string | null }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tone = (st: Sample['status']) => (st === 'approved' ? 'success' : st === 'rejected' ? 'danger' : st === 'received' ? 'info' : 'neutral');
  return (
    <>
      {purchasing.samples.length === 0 && !edit ? (
        <Card>
          <EmptyState icon={EcIcons.box} message="No samples yet. Track samples you order before placing a big order." />
        </Card>
      ) : (
        <View style={s.listCard}>
          {purchasing.samples.map((x, i) => (
            <Pressable key={x.id} onPress={() => setEdit({ ...x })} accessibilityRole="button" style={({ pressed }) => [styles.row, i > 0 && s.divider, pressed && s.pressed]}>
              <View style={s.flex}>
                <Text style={s.title}>{x.name}</Text>
                <Text style={s.small}>
                  {[suppliers.find((y) => y.id === x.supplierId)?.name, x.cost != null ? `${x.currency} ${x.cost.toFixed(2)}` : null, `ordered ${x.orderedOn}`].filter(Boolean).join(' · ')}
                </Text>
                {x.notes ? (
                  <Text style={s.small} numberOfLines={2}>
                    {x.notes}
                  </Text>
                ) : null}
              </View>
              <Badge label={x.status[0].toUpperCase() + x.status.slice(1)} tone={tone(x.status)} />
            </Pressable>
          ))}
        </View>
      )}
      {edit ? (
        <Card title={edit.id ? 'Sample' : 'New sample'}>
          <FormField label="What is it">
            <TextField value={edit.name} onChangeText={(name) => setEdit({ ...edit, name })} maxLength={150} placeholder="e.g. Linen tote, natural" accessibilityLabel="Sample name" />
          </FormField>
          <PickField label="Supplier" value={edit.supplierId} options={suppliers.map((x) => ({ id: x.id, label: x.name }))} onChange={(supplierId) => setEdit({ ...edit, supplierId })} allowNone="None" />
          <Chips
            options={[
              { id: 'ordered', label: 'Ordered' },
              { id: 'received', label: 'Received' },
              { id: 'approved', label: 'Approved' },
              { id: 'rejected', label: 'Rejected' },
            ]}
            value={edit.status}
            onChange={(status) => setEdit({ ...edit, status })}
          />
          <NumberField label="Cost" value={edit.cost} onChange={(cost) => setEdit({ ...edit, cost })} />
          <PickField label="Currency" value={edit.currency} options={CURRENCIES.map((c) => ({ id: c, label: c }))} onChange={(c) => setEdit({ ...edit, currency: c ?? 'AUD' })} />
          <FormField label="Notes (quality, sizing, changes to ask for)">
            <TextField value={edit.notes} onChangeText={(notes) => setEdit({ ...edit, notes })} multiline maxLength={2000} accessibilityLabel="Notes" />
          </FormField>
          {error ? <Text style={s.danger}>{error}</Text> : null}
          <Button
            label="Save sample"
            onPress={async () => {
              const e = await saveSample(edit);
              if (e) setError(e);
              else {
                setEdit(null);
                setError(null);
              }
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </Card>
      ) : (
        <Button
          label="Add sample"
          variant="secondary"
          onPress={() => setEdit({ id: null, supplierId: null, name: '', status: 'ordered', cost: null, currency: 'AUD', orderedOn: todayKey(), receivedOn: null, notes: '', photos: [] })}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three - 4, minHeight: 60 },
  pad: { borderRadius: Radius.medium },
});
