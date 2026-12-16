// NexGain E-commerce: Wholesale (More › Wholesale).
//   Stockists: shops you sell to, their price list, payment terms, credit limit.
//   Price lists: % off retail, or a set price + minimum quantity (MOQ) per product,
//     and a minimum order value.
//   Orders: wholesale orders (stock comes off), tax invoices (PDF, emailed from
//     your own email app), paid / unpaid, overdue reminders.
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, Text, View } from 'react-native';

import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Badge, Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { sendPurchaseOrder, sharePurchaseOrderPdf } from '@/components/purchase-order/purchase-order';
import { Colors as C } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { loadBusinessPayment, useBusinessPayment } from '@/data/invoices';
import { formatMoney } from '@/data/payroll';
import { businessUsesGst } from '@/data/super-rules';
import { useProducts } from '@/systems/retail/data/stock';

import { InfoRow, NumberField, PickField } from '../components/ec-form';
import { ecStyles as s, Pills, Tile, Tiles } from '../components/ec-ui';
import { useCatalog, variantPrice } from '../data/catalog';
import { dayKey } from '../data/reports';
import {
  blankStockist,
  createWholesaleOrder,
  invoiceHtml,
  isOverdue,
  loadPriceListItems,
  loadWholesaleOrders,
  priceLists,
  savePriceListItem,
  setInvoice,
  stockists,
  wholesalePrice,
  wholesaleProblem,
  type PriceList,
  type PriceListItem,
  type Stockist,
  type WholesaleLine,
  type WholesaleOrder,
} from '../data/wholesale';
import { variantName } from './stock-screen';

type Tab = 'orders' | 'stockists' | 'prices';
const TABS: { id: Tab; label: string }[] = [
  { id: 'orders', label: 'Orders & invoices' },
  { id: 'stockists', label: 'Stockists' },
  { id: 'prices', label: 'Price lists' },
];

export function EcommerceWholesaleScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === params.tab) ? (params.tab as Tab) : 'orders');
  const [accounts, setAccounts] = useState<Stockist[] | null>(null);
  const [lists, setLists] = useState<PriceList[]>([]);
  const [items, setItems] = useState<PriceListItem[]>([]);
  const [orders, setOrders] = useState<WholesaleOrder[]>([]);
  const reload = useCallback(() => {
    stockists.load().then(setAccounts);
    priceLists.load().then(setLists);
    loadPriceListItems().then(setItems);
    loadWholesaleOrders().then(setOrders);
    loadBusinessPayment().catch(() => undefined);
  }, []);
  useFocusEffect(reload);
  return (
    <OwnerScreen>
      <PageHeader title="Wholesale" subtitle="Selling to shops and stockists." onBack={() => goBack('/ecommerce/menu' as never)} />
      <Pills options={TABS} value={tab} onChange={setTab} />
      {accounts === null ? <ActivityIndicator color={C.accent} /> : null}
      {accounts && tab === 'orders' ? <OrdersTab accounts={accounts} lists={lists} items={items} orders={orders} reload={reload} /> : null}
      {accounts && tab === 'stockists' ? <StockistsTab accounts={accounts} lists={lists} orders={orders} reload={reload} /> : null}
      {accounts && tab === 'prices' ? <PricesTab lists={lists} items={items} reload={reload} /> : null}
    </OwnerScreen>
  );
}

const owing = (orders: WholesaleOrder[], accountId: string) => orders.filter((o) => o.accountId === accountId && !o.paidAt && o.status !== 'cancelled').reduce((t, o) => t + o.total - o.refunded, 0);

function OrdersTab({ accounts, lists, items, orders, reload }: { accounts: Stockist[]; lists: PriceList[]; items: PriceListItem[]; orders: WholesaleOrder[]; reload: () => void }) {
  const products = useProducts();
  const catalog = useCatalog();
  const business = useBusiness();
  const bank = useBusinessPayment();
  const [today] = useState(() => dayKey(new Date()));
  const [making, setMaking] = useState<{ accountId: string | null; lines: WholesaleLine[]; shipping: number; paid: boolean; note: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const account = accounts.find((a) => a.id === making?.accountId) ?? null;
  const list = lists.find((l) => l.id === account?.priceListId) ?? null;
  const unpaid = orders.filter((o) => !o.paidAt && o.status !== 'cancelled');
  const overdue = unpaid.filter((o) => isOverdue(o, today));

  const from = {
    name: business?.businessName ?? '',
    abn: business?.abn ?? '',
    email: business?.businessEmail || business?.email || '',
    phone: business?.phone ?? '',
    address: '',
    usesGst: businessUsesGst(business),
    bank: bank.account ? `${bank.accountName}\nBSB ${bank.bsb}  Account ${bank.account}` : '',
  };
  const send = async (o: WholesaleOrder, reminder: boolean) => {
    const a = accounts.find((x) => x.id === o.accountId);
    if (!a) return;
    if (!a.email) return setMsg(`Add ${a.businessName}’s email in Stockists first.`);
    const html = invoiceHtml(o, a, from);
    const subject = reminder ? `Reminder: invoice ${o.invoiceNumber} is overdue` : `Invoice ${o.invoiceNumber} from ${from.name}`;
    const body = reminder
      ? `Hi ${a.contactName.split(' ')[0] || 'there'},\n\nJust a friendly reminder that invoice ${o.invoiceNumber} for ${formatMoney(o.total - o.refunded)} was due on ${o.due}. The invoice is attached.\n\nThanks,\n${from.name}`
      : `Hi ${a.contactName.split(' ')[0] || 'there'},\n\nPlease find attached invoice ${o.invoiceNumber} for ${formatMoney(o.total - o.refunded)}, due ${o.due}.\n\nThanks for your order!\n${from.name}`;
    try {
      const r = await sendPurchaseOrder(html, { to: a.email, subject, body }, `${o.invoiceNumber}.pdf`);
      const ok = async () => {
        await setInvoice(o.id, reminder ? 'reminded' : 'sent');
        reload();
      };
      if (r === 'sent') await ok();
      else if (r === 'ask') {
        if (Platform.OS === 'web') await ok();
        else Alert.alert('Did you send it?', '', [{ text: 'No' }, { text: 'Yes, sent', onPress: ok }]);
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Couldn’t open your email app.');
    }
  };

  const options = products
    .filter((p) => !p.archived)
    .flatMap((p) =>
      p.variants.map((v) => {
        const w = wholesalePrice(variantPrice(catalog, p, v.id) ?? p.sellPrice ?? 0, v.id, list, items);
        return { id: v.id, label: variantName(p, v.id), detail: `${formatMoney(w.price)}${w.moq > 1 ? ` · min ${w.moq}` : ''}` };
      }),
    );

  return (
    <>
      <Tiles columns={2}>
        <Tile label="Owed to you" value={formatMoney(unpaid.reduce((t, o) => t + o.total - o.refunded, 0), { cents: false })} />
        <Tile label="Overdue" value={String(overdue.length)} warn={overdue.length > 0} />
      </Tiles>
      {making ? (
        <Card title="New wholesale order">
          <PickField label="Stockist" value={making.accountId} options={accounts.filter((a) => a.active).map((a) => ({ id: a.id!, label: a.businessName }))} onChange={(accountId) => setMaking({ ...making, accountId, lines: [] })} />
          {account ? <Text style={s.small}>{list ? `${list.name} prices` : 'Retail prices (no price list)'} · {account.termsDays}-day terms</Text> : null}
          {account ? (
            <PickField
              label="Add a product"
              value={null}
              options={options}
              placeholder="Choose…"
              onChange={(variantId) => {
                if (!variantId) return;
                const p = products.find((x) => x.variants.some((v) => v.id === variantId))!;
                const w = wholesalePrice(variantPrice(catalog, p, variantId) ?? p.sellPrice ?? 0, variantId, list, items);
                setMaking({ ...making, lines: [...making.lines.filter((l) => l.variantId !== variantId), { variantId, name: variantName(p, variantId), quantity: w.moq, unitPrice: w.price, moq: w.moq }] });
              }}
            />
          ) : null}
          {making.lines.map((l, i) => (
            <View key={l.variantId} style={{ gap: 4 }}>
              <View style={s.row}>
                <Text style={[s.title, s.flex]}>{l.name}</Text>
                <Pressable onPress={() => setMaking({ ...making, lines: making.lines.filter((_, n) => n !== i) })} accessibilityRole="button" accessibilityLabel={`Remove ${l.name}`}>
                  <Text style={s.danger}>Remove</Text>
                </Pressable>
              </View>
              <View style={s.row}>
                <View style={s.flex}>
                  <NumberField label={`Qty${l.moq > 1 ? ` (min ${l.moq})` : ''}`} value={l.quantity} integer onChange={(q) => setMaking({ ...making, lines: making.lines.map((x, n) => (n === i ? { ...x, quantity: q ?? 0 } : x)) })} />
                </View>
                <View style={s.flex}>
                  <NumberField label="Price each" value={l.unitPrice} onChange={(p) => setMaking({ ...making, lines: making.lines.map((x, n) => (n === i ? { ...x, unitPrice: p ?? 0 } : x)) })} />
                </View>
              </View>
            </View>
          ))}
          <NumberField label="Shipping charged" value={making.shipping} onChange={(n) => setMaking({ ...making, shipping: n ?? 0 })} />
          <SwitchRow label="Already paid" value={making.paid} onChange={(paid) => setMaking({ ...making, paid })} />
          <FormField label="Note">
            <TextField value={making.note} onChangeText={(note) => setMaking({ ...making, note })} accessibilityLabel="Note" />
          </FormField>
          <InfoRow label="Total" value={formatMoney(making.lines.reduce((t, l) => t + l.quantity * l.unitPrice, 0) + making.shipping)} strong />
          <Button
            label={busy ? 'Saving…' : 'Create order & invoice'}
            disabled={busy}
            onPress={async () => {
              if (!account) return setMsg('Choose the stockist.');
              const problem = wholesaleProblem(making.lines, list, owing(orders, account.id!), account.creditLimit);
              if (problem) return setMsg(problem);
              setBusy(true);
              const r = await createWholesaleOrder(account, making.lines, { shipping: making.shipping, paid: making.paid, note: making.note });
              setBusy(false);
              if ('error' in r) return setMsg(r.error);
              setMaking(null);
              setMsg(`Invoice ${r.invoiceNumber} made. Tap “Email invoice” below to send it.`);
              reload();
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setMaking(null)} />
        </Card>
      ) : (
        <Button label="New wholesale order" onPress={() => setMaking({ accountId: null, lines: [], shipping: 0, paid: false, note: '' })} disabled={accounts.length === 0} />
      )}
      {accounts.length === 0 ? <Text style={s.muted}>Add a stockist first (Stockists tab).</Text> : null}
      {msg ? <Text style={msg.startsWith('Invoice') ? s.body : s.danger}>{msg}</Text> : null}
      {orders.map((o) => {
        const a = accounts.find((x) => x.id === o.accountId);
        const late = isOverdue(o, today);
        return (
          <Card key={o.id}>
            <View style={s.row}>
              <View style={s.flex}>
                <Text style={s.title}>
                  {o.invoiceNumber} · {a?.businessName ?? 'Stockist'}
                </Text>
                <Text style={s.small}>
                  {o.placedAt.slice(0, 10)} · due {o.due ?? '—'}
                  {o.sentAt ? ' · sent' : ''}
                  {o.remindedAt ? ' · reminded' : ''}
                </Text>
              </View>
              <Badge label={o.paidAt ? 'Paid' : late ? 'Overdue' : 'Unpaid'} tone={o.paidAt ? 'success' : late ? 'danger' : 'warning'} />
            </View>
            <InfoRow label={`${o.items.reduce((t, i) => t + i.quantity, 0)} items`} value={formatMoney(o.total - o.refunded)} strong />
            <View style={s.row}>
              <View style={s.flex}>
                <Button label={late && !o.paidAt ? 'Send reminder' : 'Email invoice'} variant="secondary" onPress={() => a && send(o, late && !o.paidAt)} />
              </View>
              <View style={s.flex}>
                <Button
                  label={o.paidAt ? 'Mark unpaid' : 'Mark paid'}
                  variant="secondary"
                  onPress={async () => {
                    const e = await setInvoice(o.id, o.paidAt ? 'unpaid' : 'paid');
                    setMsg(e);
                    reload();
                  }}
                />
              </View>
            </View>
            {a ? <Button label="Save / print PDF" variant="secondary" onPress={() => sharePurchaseOrderPdf(invoiceHtml(o, a, from), `${o.invoiceNumber}.pdf`)} /> : null}
          </Card>
        );
      })}
    </>
  );
}

function StockistsTab({ accounts, lists, orders, reload }: { accounts: Stockist[]; lists: PriceList[]; orders: WholesaleOrder[]; reload: () => void }) {
  const [edit, setEdit] = useState<Stockist | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const field = (label: string, key: keyof Stockist, extra: object = {}) => (
    <FormField label={label}>
      <TextField value={String(edit?.[key] ?? '')} onChangeText={(t) => setEdit((x) => (x ? { ...x, [key]: t } : x))} accessibilityLabel={label} {...extra} />
    </FormField>
  );
  return (
    <>
      {edit ? (
        <Card title={edit.id ? edit.businessName : 'New stockist'}>
          {field('Shop / business name', 'businessName')}
          {field('Contact name', 'contactName')}
          {field('Email (invoices go here)', 'email', { keyboardType: 'email-address', autoCapitalize: 'none' })}
          {field('Phone', 'phone', { keyboardType: 'phone-pad' })}
          {field('ABN', 'abn', { keyboardType: 'number-pad' })}
          {field('Address', 'address', { multiline: true })}
          <PickField label="Price list" value={edit.priceListId} options={lists.map((l) => ({ id: l.id!, label: l.name }))} onChange={(priceListId) => setEdit({ ...edit, priceListId })} allowNone="Retail prices" />
          <NumberField label="Payment terms (days)" value={edit.termsDays} integer onChange={(n) => setEdit({ ...edit, termsDays: n ?? 0 })} />
          <NumberField label="Credit limit (optional)" value={edit.creditLimit} onChange={(creditLimit) => setEdit({ ...edit, creditLimit })} />
          <SwitchRow label="Active" value={edit.active} onChange={(active) => setEdit({ ...edit, active })} />
          {field('Notes', 'notes', { multiline: true })}
          <Button
            label="Save"
            onPress={async () => {
              if (!edit.businessName.trim()) return setMsg('Enter the shop’s name.');
              const r = await stockists.save(edit);
              if ('error' in r) return setMsg(r.error);
              setEdit(null);
              setMsg(null);
              reload();
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </Card>
      ) : (
        <Button label="Add a stockist" onPress={() => setEdit(blankStockist())} />
      )}
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
      {accounts.length === 0 && !edit ? <Text style={s.muted}>Add the shops that sell your products.</Text> : null}
      {accounts.length ? (
        <View style={s.listCard}>
          {accounts.map((a, i) => {
            const mine = orders.filter((o) => o.accountId === a.id);
            return (
              <Pressable key={a.id} onPress={() => setEdit(a)} accessibilityRole="button" style={({ pressed }) => [s.row, { paddingVertical: 12 }, i > 0 && s.divider, pressed && s.pressed]}>
                <View style={s.flex}>
                  <Text style={s.title}>
                    {a.businessName}
                    {a.active ? '' : ' (inactive)'}
                  </Text>
                  <Text style={s.small}>
                    {lists.find((l) => l.id === a.priceListId)?.name ?? 'Retail prices'} · {a.termsDays} days · {mine.length} orders · {formatMoney(mine.reduce((t, o) => t + o.total - o.refunded, 0), { cents: false })} total
                  </Text>
                </View>
                {owing(orders, a.id!) > 0 ? <Badge label={`Owes ${formatMoney(owing(orders, a.id!), { cents: false })}`} tone="warning" /> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </>
  );
}

function PricesTab({ lists, items, reload }: { lists: PriceList[]; items: PriceListItem[]; reload: () => void }) {
  const products = useProducts();
  const catalog = useCatalog();
  const [edit, setEdit] = useState<PriceList | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ variantId: string | null; price: number | null; moq: number | null }>({ variantId: null, price: null, moq: 1 });
  const [msg, setMsg] = useState<string | null>(null);
  const nameOf = (variantId: string) => {
    const p = products.find((x) => x.variants.some((v) => v.id === variantId));
    return p ? variantName(p, variantId) : 'Product';
  };
  return (
    <>
      {edit ? (
        <Card title={edit.id ? edit.name : 'New price list'}>
          <FormField label="Name (e.g. Standard wholesale)">
            <TextField value={edit.name} onChangeText={(name) => setEdit({ ...edit, name })} accessibilityLabel="Name" />
          </FormField>
          <NumberField label="% off retail (for products not listed)" value={edit.percentOff} onChange={(n) => setEdit({ ...edit, percentOff: Math.max(0, Math.min(100, n ?? 0)) })} />
          <NumberField label="Minimum order value" value={edit.minOrderValue} onChange={(n) => setEdit({ ...edit, minOrderValue: n ?? 0 })} />
          <Button
            label="Save"
            onPress={async () => {
              if (!edit.name.trim()) return setMsg('Give it a name.');
              const r = await priceLists.save(edit);
              if ('error' in r) return setMsg(r.error);
              setEdit(null);
              setMsg(null);
              reload();
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </Card>
      ) : (
        <Button label="New price list" onPress={() => setEdit({ id: null, name: '', percentOff: 50, minOrderValue: 0, notes: '' })} />
      )}
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
      {lists.map((l) => {
        const mine = items.filter((i) => i.priceListId === l.id);
        return (
          <Card key={l.id}>
            <Pressable onPress={() => setEdit(l)} accessibilityRole="button">
              <Text style={s.title}>{l.name}</Text>
              <Text style={s.small}>
                {l.percentOff}% off retail{l.minOrderValue ? ` · minimum order ${formatMoney(l.minOrderValue)}` : ''} · {mine.length} set prices
              </Text>
            </Pressable>
            {open === l.id ? (
              <>
                {mine.map((i) => (
                  <Pressable key={i.variantId} onPress={async () => (await savePriceListItem({ priceListId: l.id!, variantId: i.variantId, remove: true }), reload())} accessibilityRole="button" accessibilityLabel={`Remove ${nameOf(i.variantId)}`}>
                    <InfoRow label={`${nameOf(i.variantId)} ✕`} value={`${formatMoney(i.price)}${i.moq > 1 ? ` · min ${i.moq}` : ''}`} />
                  </Pressable>
                ))}
                <PickField
                  label="Set a price for"
                  value={adding.variantId}
                  options={products.filter((p) => !p.archived).flatMap((p) => p.variants.map((v) => ({ id: v.id, label: variantName(p, v.id), detail: `Retail ${formatMoney(variantPrice(catalog, p, v.id) ?? p.sellPrice ?? 0)}` })))}
                  onChange={(variantId) => setAdding({ ...adding, variantId })}
                />
                <View style={s.row}>
                  <View style={s.flex}>
                    <NumberField label="Wholesale price" value={adding.price} onChange={(price) => setAdding({ ...adding, price })} />
                  </View>
                  <View style={s.flex}>
                    <NumberField label="Minimum qty" value={adding.moq} integer onChange={(moq) => setAdding({ ...adding, moq })} />
                  </View>
                </View>
                <Button
                  label="Save price"
                  variant="secondary"
                  onPress={async () => {
                    if (!adding.variantId || adding.price == null) return setMsg('Choose the product and price.');
                    const e = await savePriceListItem({ priceListId: l.id!, variantId: adding.variantId, price: adding.price, moq: adding.moq ?? 1 });
                    setMsg(e);
                    setAdding({ variantId: null, price: null, moq: 1 });
                    reload();
                  }}
                />
              </>
            ) : (
              <Button label="Set product prices & minimums" variant="secondary" onPress={() => setOpen(l.id)} />
            )}
          </Card>
        );
      })}
    </>
  );
}
