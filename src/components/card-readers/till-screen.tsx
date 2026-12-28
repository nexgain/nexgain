// The NexGain till (Card readers & tills › Open the till). Tap items (menu
// items, products, a booking, or a custom amount), press Pay, and the exact
// total goes to the chosen card reader. NexGain waits for approved / declined /
// cancelled and saves the result on that order (card type, last 4 digits,
// approval code, terminal, surcharge, tip). Only an approved payment (or cash)
// pays it; declined or cancelled leaves it unpaid with Try again. Split
// payments (part card, part cash, or two cards), refunds from the order, and a
// "what happened?" check when the connection drops (never charged twice).
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Badge, Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { businessStore, useBusiness } from '@/data/business';
import {
  addToCart,
  answerCardPrompt,
  cancelCardPayment,
  cancelTillOrder,
  cartTotal,
  checkCardPayment,
  createTillOrder,
  isWaiting,
  lineTotal,
  loadReaders,
  loadTillOrders,
  payCash,
  paymentLine,
  providerInfo,
  refundableOf,
  refundCardPayment,
  startCardPayment,
  type CardReader,
  type OrderState,
  type Payment,
  type TillLine,
  type TillOrder,
  type TillOrderDetail,
} from '@/data/card-readers';
import { formatMoney } from '@/data/payroll';
import { supabase } from '@/lib/supabase';
import { useMenuItems } from '@/systems/hospitality/data/menu';
import { useProducts } from '@/systems/retail/data/stock';
import { useCatalog, variantPrice } from '@/systems/ecommerce/data/catalog';
import { Chips, NumberField } from '@/systems/ecommerce/components/ec-form';

type Item = Omit<TillLine, 'quantity'> & { bookingId?: string };

function useItems(system: string | undefined, q: string): Item[] {
  const menu = useMenuItems();
  const products = useProducts();
  const catalog = useCatalog();
  const [bookings, setBookings] = useState<Item[]>([]);
  useFocusEffect(
    useCallback(() => {
      if (system !== 'bookings') return;
      const biz = businessStore.get()?.id;
      if (!biz) return;
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      const end = new Date(start.getTime() + 2 * 86_400_000);
      supabase
        .from('bookings')
        .select('id, customer_name, starts_at, price')
        .eq('business_id', biz)
        .in('status', ['confirmed', 'completed'])
        .is('paid_at', null)
        .gte('starts_at', new Date(start.getTime() - 86_400_000).toISOString())
        .lt('starts_at', end.toISOString())
        .order('starts_at')
        .then(({ data }) =>
          setBookings(
            ((data ?? []) as { id: string; customer_name: string; starts_at: string; price: number | null }[])
              .filter((b) => Number(b.price) > 0)
              .map((b) => ({
                key: `booking:${b.id}`,
                bookingId: b.id,
                name: `Booking: ${b.customer_name}`,
                variation: new Date(b.starts_at).toLocaleString('en-AU', { weekday: 'short', hour: 'numeric', minute: '2-digit' }),
                sku: '',
                unitPrice: Number(b.price),
              })),
          ),
        );
    }, [system]),
  );
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const all: Item[] =
    system === 'hospitality' || system === 'leisure'
      ? menu.filter((m) => m.active).map((m) => ({ key: `menu:${m.id}`, menuItemId: m.id, name: m.name, variation: '', sku: '', unitPrice: m.price }))
      : system === 'retail' || system === 'ecommerce'
        ? products
            .filter((p) => !p.archived)
            .flatMap((p) =>
              p.variants.map((v) => ({
                key: `variant:${v.id}`,
                variantId: v.id,
                name: p.name,
                variation: [v.size, v.colour].filter(Boolean).join(' / '),
                sku: v.sku || p.sku,
                unitPrice: variantPrice(catalog, p, v.id) ?? p.sellPrice ?? 0,
              })),
            )
        : bookings;
  return all.filter((i) => words.every((w) => `${i.name} ${i.variation} ${i.sku}`.toLowerCase().includes(w))).slice(0, 60);
}

export function TillScreen() {
  const business = useBusiness();
  const system = business?.systemType;
  const [q, setQ] = useState('');
  const items = useItems(system, q);
  const [lines, setLines] = useState<TillLine[]>([]);
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [custom, setCustom] = useState<{ name: string; amount: number | null } | null>(null);
  const [order, setOrder] = useState<TillOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<TillOrderDetail[]>([]);
  const reloadHistory = useCallback(() => {
    loadTillOrders(20).then(setHistory);
  }, []);
  useFocusEffect(reloadHistory);
  const total = cartTotal(lines);

  if (order) {
    return (
      <PayPanel
        order={order}
        onFinished={() => {
          setOrder(null);
          setLines([]);
          setBookingId(null);
          reloadHistory();
        }}
      />
    );
  }

  return (
    <OwnerScreen>
      <PageHeader title="Till" subtitle="Tap items, then Pay. The total goes to your card reader." onBack={() => goBack()} />
      <View style={styles.search}>
        <TextInput value={q} onChangeText={setQ} placeholder={system === 'bookings' ? 'Search bookings' : 'Search items'} placeholderTextColor={C.textSecondary} style={styles.searchInput} accessibilityLabel="Search items" />
      </View>
      <View style={styles.grid}>
        {items.map((i) => (
          <Pressable
            key={i.key}
            onPress={() => {
              if (i.bookingId) setBookingId(i.bookingId);
              setLines((l) => addToCart(l, i));
            }}
            accessibilityRole="button"
            accessibilityLabel={`Add ${i.name} ${formatMoney(i.unitPrice)}`}
            style={({ pressed }) => [styles.item, pressed && styles.pressed]}>
            <Text style={styles.itemName} numberOfLines={2}>
              {i.name}
            </Text>
            {i.variation ? <Text style={styles.small}>{i.variation}</Text> : null}
            <Text style={styles.itemPrice}>{formatMoney(i.unitPrice)}</Text>
          </Pressable>
        ))}
        <Pressable onPress={() => setCustom({ name: '', amount: null })} accessibilityRole="button" style={({ pressed }) => [styles.item, styles.customItem, pressed && styles.pressed]}>
          <Text style={styles.itemName}>+ Custom amount</Text>
        </Pressable>
      </View>
      {items.length === 0 ? <Text style={styles.muted}>{system === 'bookings' ? 'No unpaid bookings today or tomorrow. Use a custom amount.' : 'No items found. Use a custom amount.'}</Text> : null}
      {custom ? (
        <Card title="Custom amount">
          <FormField label="What for">
            <TextField value={custom.name} onChangeText={(name) => setCustom({ ...custom, name })} accessibilityLabel="What for" />
          </FormField>
          <NumberField label="Amount (incl. GST)" value={custom.amount} onChange={(amount) => setCustom({ ...custom, amount })} />
          <Button
            label="Add"
            onPress={() => {
              if (!custom.amount || custom.amount <= 0) return;
              setLines((l) => [...l, { key: `custom:${Date.now()}`, name: custom.name.trim() || 'Custom amount', variation: '', sku: '', quantity: 1, unitPrice: custom.amount! }]);
              setCustom(null);
            }}
          />
        </Card>
      ) : null}

      <Card title="This sale">
        {lines.length === 0 ? <Text style={styles.muted}>Nothing yet. Tap an item.</Text> : null}
        {lines.map((l) => (
          <View key={l.key} style={styles.line}>
            <View style={styles.flex}>
              <Text style={styles.body}>
                {l.name}
                {l.variation ? ` (${l.variation})` : ''}
              </Text>
              <Text style={styles.small}>{formatMoney(l.unitPrice)} each</Text>
            </View>
            <Pressable onPress={() => setLines((all) => all.flatMap((x) => (x.key !== l.key ? [x] : x.quantity > 1 ? [{ ...x, quantity: x.quantity - 1 }] : [])))} accessibilityRole="button" accessibilityLabel={`One less ${l.name}`} style={styles.qtyButton}>
              <Text style={styles.qtyText}>−</Text>
            </Pressable>
            <Text style={styles.qty}>{l.quantity}</Text>
            <Pressable onPress={() => setLines((all) => all.map((x) => (x.key === l.key ? { ...x, quantity: x.quantity + 1 } : x)))} accessibilityRole="button" accessibilityLabel={`One more ${l.name}`} style={styles.qtyButton}>
              <Text style={styles.qtyText}>+</Text>
            </Pressable>
            <Text style={styles.lineTotal}>{formatMoney(lineTotal(l))}</Text>
          </View>
        ))}
        <View style={styles.line}>
          <Text style={[styles.totalLabel, styles.flex]}>Total</Text>
          <Text style={styles.total}>{formatMoney(total)}</Text>
        </View>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button
          label={busy ? 'Starting…' : `Pay ${formatMoney(total)}`}
          disabled={busy || total <= 0}
          onPress={async () => {
            setBusy(true);
            const r = await createTillOrder(lines, { bookingId });
            setBusy(false);
            if ('error' in r) return setError(r.error);
            setError(null);
            setOrder(r);
          }}
        />
        {lines.length ? <Button label="Clear" variant="secondary" onPress={() => (setLines([]), setBookingId(null))} /> : null}
      </Card>
      <History orders={history} onChanged={reloadHistory} />
    </OwnerScreen>
  );
}

/** Paying one order: card on a reader and / or cash, until it's paid. */
function PayPanel({ order, onFinished }: { order: TillOrder; onFinished: () => void }) {
  const [readers, setReaders] = useState<CardReader[] | null>(null);
  const [readerId, setReaderId] = useState<string | null>(null);
  const [state, setState] = useState<OrderState>({ status: 'open', paidAmount: 0, total: order.total, refunded: 0 });
  const [amount, setAmount] = useState<number | null>(order.total);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [done, setDone] = useState<Payment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useFocusEffect(
    useCallback(() => {
      loadReaders().then((all) => {
        const usable = all.filter((r) => r.provider !== 'fpos' && r.status !== 'disconnected' && providerInfo(r.provider)?.tillPayments);
        setReaders(usable);
        setReaderId((id) => id ?? usable.find((r) => r.status === 'connected')?.id ?? usable[0]?.id ?? null);
      });
    }, []),
  );
  const remaining = Math.max(0, Math.round((state.total - state.paidAmount) * 100) / 100);

  // While the machine is working: ask what happened every 2 seconds.
  const active = payment && isWaiting(payment) ? payment.id : null;
  const finish = useRef(onFinished);
  useEffect(() => {
    finish.current = onFinished;
  });
  useEffect(() => {
    if (!active) return;
    let live = true;
    const tick = async () => {
      const r = await checkCardPayment(active);
      if (!live || !r.payment) return;
      setPayment(r.payment);
      if (r.order) setState(r.order);
      if (!isWaiting(r.payment)) {
        setDone((d) => [...d.filter((x) => x.id !== r.payment!.id), r.payment!]);
        if (r.order) setAmount(Math.max(0, Math.round((r.order.total - r.order.paidAmount) * 100) / 100));
      }
    };
    const id = setInterval(tick, 2000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [active]);

  const reader = readers?.find((r) => r.id === readerId) ?? null;
  if (state.status === 'paid') {
    return (
      <OwnerScreen>
        <PageHeader title={`Order #${order.number} paid`} subtitle={formatMoney(order.total)} />
        <Card>
          <Text style={styles.paid}>Paid ✓</Text>
          {done
            .filter((p) => p.status === 'approved')
            .map((p) => (
              <Text key={p.id} style={styles.body}>
                {formatMoney(p.amount)} · {paymentLine(p)}
                {p.surcharge ? ` · surcharge ${formatMoney(p.surcharge)}` : ''}
                {p.tip ? ` · tip ${formatMoney(p.tip)}` : ''}
              </Text>
            ))}
          <Text style={styles.muted}>Saved as a sale: it’s in your sales, best sellers, stock and GST.</Text>
          <Button label="New sale" onPress={onFinished} />
        </Card>
      </OwnerScreen>
    );
  }

  return (
    <OwnerScreen>
      <PageHeader title={`Order #${order.number}`} subtitle={`${formatMoney(order.total)} · ${state.paidAmount ? `${formatMoney(remaining)} left to pay` : 'not paid yet'}`} />
      {payment && isWaiting(payment) ? (
        <Card title={payment.status === 'unknown' ? 'Checking what happened…' : `Charging ${formatMoney(payment.amount)} on ${reader?.name ?? 'the reader'}`}>
          <ActivityIndicator color={C.accent} />
          <Text style={styles.body}>{payment.message || 'Waiting for the customer to tap, insert or swipe…'}</Text>
          {payment.status === 'unknown' ? (
            <Text style={styles.muted}>The machine hasn’t answered. NexGain keeps asking it, so this payment can’t be charged twice. Check the machine’s screen too.</Text>
          ) : null}
          {payment.question ? (
            <>
              <Text style={styles.body}>The machine asks: {payment.question.text}</Text>
              <View style={styles.row}>
                {payment.question.options.map((o) => (
                  <View key={o} style={styles.flex}>
                    <Button label={o} variant="secondary" onPress={() => answerCardPrompt(payment.id, payment.question!.id, o)} />
                  </View>
                ))}
              </View>
            </>
          ) : null}
          <Button
            label="Cancel on the machine"
            variant="secondary"
            onPress={async () => {
              const r = await cancelCardPayment(payment.id);
              if (r.data?.error) setError(r.data.error);
            }}
          />
        </Card>
      ) : (
        <Card title="Take payment">
          {payment && (payment.status === 'declined' || payment.status === 'cancelled' || payment.status === 'error') ? (
            <View style={styles.failed}>
              <Text style={styles.error}>
                {payment.status === 'declined' ? 'Declined' : payment.status === 'cancelled' ? 'Cancelled' : 'Didn’t go through'}: {payment.message}
              </Text>
              <Text style={styles.muted}>Nothing was charged. The order is still unpaid.</Text>
            </View>
          ) : null}
          <NumberField label="Amount to take now" value={amount} onChange={setAmount} hint={state.paidAmount ? `${formatMoney(state.paidAmount)} paid so far` : 'Change it to split the bill (e.g. part card, part cash).'} />
          {readers === null ? <ActivityIndicator color={C.accent} /> : null}
          {readers && readers.length ? (
            <Chips options={readers.map((r) => ({ id: r.id, label: `${r.name}${r.status === 'waiting_approval' ? ' (waiting on approval)' : ''}` }))} value={readerId} onChange={setReaderId} />
          ) : readers ? (
            <Text style={styles.muted}>No card reader connected yet (Integrations › Card readers & tills). You can still take cash.</Text>
          ) : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          {reader ? (
            <Button
              label={busy ? 'Sending…' : `${payment && payment.status !== 'approved' ? 'Try again: ' : ''}Charge ${formatMoney(amount ?? 0)} on ${reader.name}`}
              disabled={busy || !amount || amount <= 0 || amount > remaining + 0.005}
              onPress={async () => {
                setBusy(true);
                setError(null);
                const r = await startCardPayment(order.id, reader.id, amount!);
                setBusy(false);
                if (r.payment) setPayment(r.payment);
                if (r.error) setError(r.error);
              }}
            />
          ) : null}
          <Button
            label={`Cash ${formatMoney(amount ?? 0)}`}
            variant="secondary"
            disabled={busy || !amount || amount <= 0 || amount > remaining + 0.005}
            onPress={async () => {
              setBusy(true);
              const r = await payCash(order.id, amount!);
              setBusy(false);
              if ('error' in r) return setError(r.error);
              setDone((d) => [...d, { id: `cash${Date.now()}`, tillOrderId: order.id, provider: 'cash', kind: 'purchase', amount: amount!, surcharge: 0, tip: 0, status: 'approved', cardType: '', last4: '', approvalCode: '', terminalId: '', message: 'Cash', question: null, createdAt: new Date().toISOString() }]);
              setState(r);
              setAmount(Math.max(0, Math.round((r.total - r.paidAmount) * 100) / 100));
            }}
          />
          {!state.paidAmount ? (
            <Button
              label="Cancel this order"
              variant="secondary"
              onPress={async () => {
                const e = await cancelTillOrder(order.id);
                if (e) return setError(e);
                finish.current();
              }}
            />
          ) : null}
        </Card>
      )}
      {done.length ? (
        <Card title="Payments on this order">
          {done.map((p) => (
            <Text key={p.id} style={p.status === 'approved' ? styles.body : styles.muted}>
              {formatMoney(p.amount)} · {p.status === 'approved' ? paymentLine(p) : `${p.status}: ${p.message}`}
            </Text>
          ))}
        </Card>
      ) : null}
    </OwnerScreen>
  );
}

/** Recent till orders, with refunds. */
function History({ orders, onChanged }: { orders: TillOrderDetail[]; onChanged: () => void }) {
  const [refunding, setRefunding] = useState<{ order: TillOrderDetail; payment: Payment; amount: number | null } | null>(null);
  const [waiting, setWaiting] = useState<Payment | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const active = waiting && isWaiting(waiting) ? waiting.id : null;
  const changed = useRef(onChanged);
  useEffect(() => {
    changed.current = onChanged;
  });
  useEffect(() => {
    if (!active) return;
    const id = setInterval(async () => {
      const r = await checkCardPayment(active);
      if (!r.payment) return;
      setWaiting(r.payment);
      if (!isWaiting(r.payment)) {
        setMsg(r.payment.status === 'approved' ? `Refunded ${formatMoney(r.payment.amount)} ✓` : `Refund ${r.payment.status}: ${r.payment.message}`);
        changed.current();
      }
    }, 2000);
    return () => clearInterval(id);
  }, [active]);
  if (!orders.length) return null;
  return (
    <>
      <Text style={styles.heading}>Recent till orders</Text>
      {msg ? <Text style={styles.body}>{msg}</Text> : null}
      {waiting && isWaiting(waiting) ? (
        <Card>
          <ActivityIndicator color={C.accent} />
          <Text style={styles.body}>Refund on the machine: {waiting.message}</Text>
        </Card>
      ) : null}
      {orders.map((o) => (
        <Card key={o.id}>
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text style={styles.name}>
                #{o.number} · {formatMoney(o.total)}
              </Text>
              <Text style={styles.small}>
                {new Date(o.createdAt).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · {o.lines.map((l) => `${l.name}${l.quantity !== 1 ? ` ×${l.quantity}` : ''}`).join(', ')}
              </Text>
            </View>
            <Badge
              label={o.status === 'part_refunded' ? 'Part refunded' : o.status[0].toUpperCase() + o.status.slice(1)}
              tone={o.status === 'paid' ? 'success' : o.status === 'open' ? 'warning' : o.status === 'cancelled' ? 'neutral' : 'info'}
            />
          </View>
          {o.payments.map((p) => (
            <View key={p.id} style={styles.row}>
              <Text style={[styles.small, styles.flex]}>
                {p.kind === 'refund' ? 'Refund ' : ''}
                {formatMoney(p.amount)} · {p.status === 'approved' ? paymentLine(p) : p.status}
              </Text>
              {p.kind === 'purchase' && p.status === 'approved' && (o.status === 'paid' || o.status === 'part_refunded') && refundableOf(p, o.payments) > 0 ? (
                <Pressable onPress={() => setRefunding({ order: o, payment: p, amount: refundableOf(p, o.payments) })} accessibilityRole="button" hitSlop={8}>
                  <Text style={styles.link}>Refund</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
          {refunding?.order.id === o.id ? (
            <>
              <NumberField label="Refund amount" value={refunding.amount} onChange={(amount) => setRefunding({ ...refunding, amount })} />
              <Button
                label={refunding.payment.provider === 'cash' ? 'Refund in cash' : 'Refund to the card (on the machine)'}
                onPress={async () => {
                  const amount = refunding.amount ?? 0;
                  if (amount <= 0) return;
                  if (refunding.payment.provider === 'cash') {
                    const r = await payCash(o.id, amount, true);
                    setMsg('error' in r ? r.error : `Refunded ${formatMoney(amount)} in cash ✓`);
                    onChanged();
                  } else {
                    const r = await refundCardPayment(refunding.payment.id, amount);
                    if (r.payment) setWaiting(r.payment);
                    if (r.error) setMsg(r.error);
                  }
                  setRefunding(null);
                }}
              />
              <Button label="Cancel" variant="secondary" onPress={() => setRefunding(null)} />
            </>
          ) : null}
        </Card>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  heading: { color: C.text, fontSize: 18, fontWeight: '700', marginTop: Spacing.two },
  name: { color: C.text, fontSize: 16, fontWeight: '600' },
  body: { color: C.text, fontSize: 15, lineHeight: 21 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 19 },
  small: { color: C.textSecondary, fontSize: 12, lineHeight: 17 },
  error: { color: C.danger, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  link: { color: C.accent, fontSize: 15, fontWeight: '600' },
  paid: { color: C.success, fontSize: 28, fontWeight: '800' },
  failed: { gap: 4, padding: Spacing.two, borderRadius: Radius.medium, backgroundColor: C.dangerSoft },
  search: { minHeight: 44, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, paddingHorizontal: Spacing.three, justifyContent: 'center' },
  searchInput: { color: C.text, fontSize: 15, minHeight: 42 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  item: { width: '31%', minHeight: 76, padding: Spacing.two, borderRadius: Radius.medium, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, justifyContent: 'space-between' },
  customItem: { borderStyle: 'dashed', justifyContent: 'center' },
  itemName: { color: C.text, fontSize: 14, fontWeight: '600' },
  itemPrice: { color: C.accent, fontSize: 14, fontWeight: '700' },
  pressed: { opacity: 0.7 },
  line: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: 4 },
  qtyButton: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center' },
  qtyText: { color: C.text, fontSize: 18, fontWeight: '700' },
  qty: { color: C.text, fontSize: 15, minWidth: 22, textAlign: 'center' },
  lineTotal: { color: C.text, fontSize: 15, fontWeight: '600', minWidth: 70, textAlign: 'right' },
  totalLabel: { color: C.text, fontSize: 17, fontWeight: '700' },
  total: { color: C.text, fontSize: 22, fontWeight: '800' },
});
