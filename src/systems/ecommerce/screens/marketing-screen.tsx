// NexGain E-commerce: Marketing (More › Marketing; Home's "Create discount").
//   Discounts:  create codes (also made on Shopify for % / $ off), uses,
//               revenue and profit after the discount.
//   Follow-ups: the automatic emails (welcome, after purchase, review request,
//               win-back, birthday, back in stock): only to customers who
//               agreed, with an unsubscribe link (Spam Act). Back-in-stock lists.
//   Influencers / Affiliates: gifted products (taken off stock as "gift"),
//               posted + link, code, sales from it, commission owed / paid.
//   Loyalty:    points per dollar on paid orders.  Gift cards: balances.
//   Klaviyo, Mailchimp and abandoned carts: coming soon.
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Badge, Button, Card, EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { todayKey } from '@/data/business-time';
import { formatMoney } from '@/data/payroll';
import { useProducts } from '@/systems/retail/data/stock';

import { EcIcons, ecStyles as s, Pills } from '../components/ec-ui';
import { Chips, InfoRow, NumberField, PickField } from '../components/ec-form';
import { adjustStock } from '../data/catalog';
import {
  addBackInStock,
  changeGiftCard,
  createGiftCard,
  FLOW_DEFAULTS,
  loadDiscountReport,
  loadDiscounts,
  loadFlows,
  loadGiftCards,
  loadLoyalty,
  loadPartners,
  newGiftCode,
  saveDiscount,
  saveFlow,
  saveLoyalty,
  savePartner,
  type Discount,
  type DiscountDraft,
  type Flow,
  type GiftCard,
  type LoyaltySettings,
  type Partner,
} from '../data/customers';
import { useEcommerce } from '../data/ecommerce';
import { variantName } from './stock-screen';

type Tab = 'discounts' | 'flows' | 'influencers' | 'affiliates' | 'loyalty' | 'gift';
const TABS: { id: Tab; label: string }[] = [
  { id: 'discounts', label: 'Discounts' },
  { id: 'flows', label: 'Follow-ups' },
  { id: 'influencers', label: 'Influencers' },
  { id: 'affiliates', label: 'Affiliates' },
  { id: 'loyalty', label: 'Loyalty' },
  { id: 'gift', label: 'Gift cards' },
];

export function EcommerceMarketingScreen() {
  const params = useLocalSearchParams<{ tab?: string; new?: string }>();
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === params.tab) ? (params.tab as Tab) : 'discounts');
  return (
    <OwnerScreen>
      <PageHeader title="Marketing" subtitle="Discounts, follow-up emails, influencers and loyalty." onBack={() => goBack('/ecommerce/menu' as never)} />
      <Pills options={TABS} value={tab} onChange={setTab} />
      {tab === 'discounts' ? <Discounts startNew={params.new === '1'} /> : null}
      {tab === 'flows' ? <Flows /> : null}
      {tab === 'influencers' ? <Partners kind="influencer" /> : null}
      {tab === 'affiliates' ? <Partners kind="affiliate" /> : null}
      {tab === 'loyalty' ? <Loyalty /> : null}
      {tab === 'gift' ? <GiftCards /> : null}
      <Card>
        <Text style={s.title}>Klaviyo & Mailchimp</Text>
        <Text style={s.small}>Campaign and flow revenue from Klaviyo or Mailchimp, and abandoned cart stats from Shopify: coming soon.</Text>
      </Card>
    </OwnerScreen>
  );
}

// ---------------------------------------------------------------------------

function Discounts({ startNew }: { startNew: boolean }) {
  const ec = useEcommerce();
  const shopify = ec.channels.find((c) => c.kind === 'shopify' && c.status === 'connected') ?? null;
  const [list, setList] = useState<Discount[] | null>(null);
  const [report, setReport] = useState<Map<string, { uses: number; revenue: number; discount: number; profit: number }>>(new Map());
  const [draft, setDraft] = useState<DiscountDraft | null>(
    startNew ? { code: '', title: '', kind: 'percent', value: 10, startsAt: new Date().toISOString(), endsAt: null, usageLimit: null, oncePerCustomer: false, minSubtotal: null, channelId: null, active: true } : null,
  );
  const [toShopify, setToShopify] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    loadDiscounts().then(setList);
    loadDiscountReport().then(setReport);
  }, []);
  useFocusEffect(reload);

  return (
    <>
      {draft ? (
        <Card title="New discount code">
          <FormField label="Code">
            <TextField value={draft.code} onChangeText={(code) => setDraft({ ...draft, code: code.toUpperCase().replace(/\s/g, '') })} autoCapitalize="characters" placeholder="e.g. SPRING15" accessibilityLabel="Discount code" />
          </FormField>
          <Chips
            options={[
              { id: 'percent', label: '% off' },
              { id: 'amount', label: '$ off' },
              { id: 'free_shipping', label: 'Free shipping' },
            ]}
            value={draft.kind}
            onChange={(kind) => setDraft({ ...draft, kind })}
          />
          {draft.kind !== 'free_shipping' ? <NumberField label={draft.kind === 'percent' ? 'Percent off' : 'Dollars off'} value={draft.value} onChange={(n) => setDraft({ ...draft, value: n ?? 0 })} /> : null}
          <FormField label="Ends (YYYY-MM-DD, optional)">
            <TextField value={draft.endsAt?.slice(0, 10) ?? ''} onChangeText={(t) => setDraft({ ...draft, endsAt: t.trim() ? `${t.trim()}T23:59:59+10:00` : null })} accessibilityLabel="End date" />
          </FormField>
          <NumberField label="Minimum order ($, optional)" value={draft.minSubtotal} onChange={(minSubtotal) => setDraft({ ...draft, minSubtotal })} />
          <NumberField label="Total uses allowed (optional)" value={draft.usageLimit} integer onChange={(usageLimit) => setDraft({ ...draft, usageLimit })} />
          <SwitchRow label="Once per customer" value={draft.oncePerCustomer} onChange={(oncePerCustomer) => setDraft({ ...draft, oncePerCustomer })} />
          {shopify ? <SwitchRow label="Create it on Shopify too" hint={draft.kind === 'free_shipping' ? 'Free shipping codes: create them in Shopify (coming soon here).' : undefined} value={toShopify} onChange={setToShopify} /> : null}
          {error ? <Text style={s.danger}>{error}</Text> : null}
          <Button
            label="Save discount"
            onPress={async () => {
              const e = await saveDiscount(draft, shopify && toShopify ? shopify.id : null);
              setError(e);
              if (!e || e.startsWith('Saved in NexGain')) {
                setDraft(null);
                reload();
              }
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setDraft(null)} />
        </Card>
      ) : (
        <Button
          label="Create discount"
          onPress={() => setDraft({ code: '', title: '', kind: 'percent', value: 10, startsAt: new Date().toISOString(), endsAt: null, usageLimit: null, oncePerCustomer: false, minSubtotal: null, channelId: null, active: true })}
        />
      )}
      {list === null ? <ActivityIndicator color={C.accent} /> : null}
      {list && list.length === 0 && !draft ? (
        <Card>
          <EmptyState icon={EcIcons.discount} message="No discount codes yet." />
        </Card>
      ) : null}
      {(list ?? []).map((d) => {
        const r = report.get(d.code.toUpperCase());
        return (
          <Card key={d.id}>
            <View style={s.row}>
              <Text style={[s.title, s.flex]}>{d.code}</Text>
              <Badge label={d.kind === 'percent' ? `${d.value}% off` : d.kind === 'amount' ? `${formatMoney(d.value)} off` : 'Free shipping'} tone="info" />
              {d.externalId ? <Badge label="On Shopify" tone="success" /> : null}
            </View>
            <Text style={s.small}>
              {d.endsAt ? `Ends ${d.endsAt.slice(0, 10)}` : 'No end date'}
              {d.usageLimit ? ` · ${d.usageLimit} uses max` : ''}
              {d.minSubtotal ? ` · min ${formatMoney(d.minSubtotal)}` : ''}
            </Text>
            {r ? (
              <Text style={s.body}>
                {r.uses} use{r.uses === 1 ? '' : 's'} · revenue {formatMoney(r.revenue, { cents: false })} · discount given {formatMoney(r.discount, { cents: false })} · profit after discount{' '}
                <Text style={r.profit < 0 ? s.danger : undefined}>{formatMoney(r.profit, { cents: false })}</Text>
              </Text>
            ) : (
              <Text style={s.small}>Not used yet.</Text>
            )}
            {d.syncError ? <Text style={[s.small, s.danger]}>{d.syncError}</Text> : null}
          </Card>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------------------

function Flows() {
  const products = useProducts();
  const [list, setList] = useState<Flow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [bis, setBis] = useState<{ variantId: string | null; email: string; name: string }>({ variantId: null, email: '', name: '' });
  const reload = useCallback(() => {
    loadFlows().then(setList);
  }, []);
  useFocusEffect(reload);
  if (!list) return <ActivityIndicator color={C.accent} />;
  const set = (kind: string, c: Partial<Flow>) => setList(list.map((f) => (f.kind === kind ? { ...f, ...c } : f)));
  return (
    <>
      <Text style={s.small}>Sent from your own Gmail / Outlook each morning, only to customers who agreed to marketing, with an unsubscribe link (Australian Spam Act).</Text>
      {message ? <Text style={message.error ? s.danger : styles.ok}>{message.text}</Text> : null}
      {list.map((f) => {
        const d = FLOW_DEFAULTS[f.kind];
        return (
          <Card key={f.kind}>
            <Pressable onPress={() => setOpen(open === f.kind ? null : f.kind)} accessibilityRole="button" style={s.row}>
              <View style={s.flex}>
                <Text style={s.title}>{d.title}</Text>
                <Text style={s.small}>
                  {f.delayDays} {d.when}
                </Text>
              </View>
              <Badge label={f.enabled ? 'On' : 'Off'} tone={f.enabled ? 'success' : 'neutral'} />
            </Pressable>
            {open === f.kind ? (
              <View style={styles.form}>
                <SwitchRow label="Send this email" value={f.enabled} onChange={(enabled) => set(f.kind, { enabled })} />
                <NumberField label={`Days (${d.when})`} value={f.delayDays} integer onChange={(n) => set(f.kind, { delayDays: n ?? 0 })} />
                <FormField label="Subject">
                  <TextField value={f.subject} onChangeText={(subject) => set(f.kind, { subject })} accessibilityLabel="Subject" />
                </FormField>
                <FormField label="Message ({first_name}, {product}, {discount_code}, {business_name})">
                  <TextField value={f.message} onChangeText={(message) => set(f.kind, { message })} multiline accessibilityLabel="Message" />
                </FormField>
                <FormField label="Discount code (optional)">
                  <TextField value={f.discountCode} onChangeText={(discountCode) => set(f.kind, { discountCode: discountCode.toUpperCase() })} autoCapitalize="characters" accessibilityLabel="Discount code" />
                </FormField>
                <Button
                  label="Save"
                  onPress={async () => {
                    const e = await saveFlow(f);
                    setMessage(e ? { text: e, error: true } : { text: `${d.title} saved.` });
                    if (!e) reload();
                  }}
                />
              </View>
            ) : null}
          </Card>
        );
      })}
      <Card title="Back-in-stock list">
        <Text style={s.small}>People who asked to be told when something is back. They get the back-in-stock email once it has stock.</Text>
        <PickField label="Product" value={bis.variantId} options={products.flatMap((p) => p.variants.map((v) => ({ id: v.id, label: variantName(p, v.id) })))} onChange={(variantId) => setBis({ ...bis, variantId })} />
        <FormField label="Their email">
          <TextField value={bis.email} onChangeText={(email) => setBis({ ...bis, email })} keyboardType="email-address" autoCapitalize="none" accessibilityLabel="Email" />
        </FormField>
        <FormField label="Name">
          <TextField value={bis.name} onChangeText={(name) => setBis({ ...bis, name })} accessibilityLabel="Name" />
        </FormField>
        <Button
          label="Add to the list"
          variant="secondary"
          onPress={async () => {
            if (!bis.variantId) return setMessage({ text: 'Choose the product.', error: true });
            const e = await addBackInStock(bis.variantId, bis.email, bis.name);
            setMessage(e ? { text: e, error: true } : { text: 'Added. They’ll be emailed when it’s back.' });
            if (!e) setBis({ variantId: bis.variantId, email: '', name: '' });
          }}
        />
      </Card>
    </>
  );
}

// ---------------------------------------------------------------------------

function Partners({ kind }: { kind: 'influencer' | 'affiliate' }) {
  const products = useProducts();
  const [data, setData] = useState<Awaited<ReturnType<typeof loadPartners>> | null>(null);
  const [edit, setEdit] = useState<(Omit<Partner, 'id'> & { id: string | null }) | null>(null);
  const [gift, setGift] = useState<{ variantId: string | null; qty: number | null }>({ variantId: null, qty: 1 });
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    loadPartners().then(setData);
  }, []);
  useFocusEffect(reload);
  if (!data) return <ActivityIndicator color={C.accent} />;
  const list = data.list.filter((p) => p.kind === kind);
  const variantOptions = products.flatMap((p) => p.variants.map((v) => ({ id: v.id, label: variantName(p, v.id) })));
  const blank = { id: null, kind, name: '', handle: '', platform: kind === 'influencer' ? 'Instagram' : '', email: '', discountCode: '', commissionPercent: kind === 'affiliate' ? 10 : 0, commissionPaid: 0, posted: false, postUrl: '', gifts: [], notes: '' } as const;

  return (
    <>
      {list.length === 0 && !edit ? (
        <Card>
          <EmptyState icon={EcIcons.ads} message={kind === 'influencer' ? 'No influencers yet. Track who you gift products to, whether they posted, and the sales from their code.' : 'No affiliates yet. Give each one a discount code and a commission.'} />
        </Card>
      ) : null}
      {list.map((p) => {
        const r = data.report.get(p.id);
        return (
          <Pressable key={p.id} onPress={() => setEdit({ ...p })} accessibilityRole="button">
            <Card>
              <View style={s.row}>
                <View style={s.flex}>
                  <Text style={s.title}>
                    {p.name} {p.handle ? <Text style={s.small}>{p.handle}</Text> : null}
                  </Text>
                  <Text style={s.small}>
                    {[p.platform, p.discountCode ? `code ${p.discountCode}` : null, p.commissionPercent ? `${p.commissionPercent}% commission` : null, p.gifts.length ? `${p.gifts.reduce((t, g) => t + g.quantity, 0)} gifted` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                {kind === 'influencer' ? <Badge label={p.posted ? 'Posted' : 'Not posted'} tone={p.posted ? 'success' : 'warning'} /> : null}
              </View>
              {r ? (
                <Text style={s.body}>
                  {r.orders} order{r.orders === 1 ? '' : 's'} · {formatMoney(r.sales, { cents: false })} sales{r.owed > 0 ? ` · owed ${formatMoney(r.owed)}` : ''}
                </Text>
              ) : null}
            </Card>
          </Pressable>
        );
      })}
      {edit ? (
        <Card title={edit.id ? edit.name : kind === 'influencer' ? 'New influencer' : 'New affiliate'}>
          <FormField label="Name">
            <TextField value={edit.name} onChangeText={(name) => setEdit({ ...edit, name })} accessibilityLabel="Name" />
          </FormField>
          <FormField label="Handle / website">
            <TextField value={edit.handle} onChangeText={(handle) => setEdit({ ...edit, handle })} autoCapitalize="none" accessibilityLabel="Handle" />
          </FormField>
          <FormField label="Platform">
            <TextField value={edit.platform} onChangeText={(platform) => setEdit({ ...edit, platform })} accessibilityLabel="Platform" />
          </FormField>
          <FormField label="Email">
            <TextField value={edit.email} onChangeText={(email) => setEdit({ ...edit, email })} keyboardType="email-address" autoCapitalize="none" accessibilityLabel="Email" />
          </FormField>
          <FormField label="Their discount code (sales are counted from it)">
            <TextField value={edit.discountCode} onChangeText={(discountCode) => setEdit({ ...edit, discountCode: discountCode.toUpperCase() })} autoCapitalize="characters" accessibilityLabel="Discount code" />
          </FormField>
          <NumberField label="Commission % of sales (ex GST)" value={edit.commissionPercent} onChange={(n) => setEdit({ ...edit, commissionPercent: n ?? 0 })} />
          <NumberField label="Commission paid so far ($)" value={edit.commissionPaid} onChange={(n) => setEdit({ ...edit, commissionPaid: n ?? 0 })} />
          {kind === 'influencer' ? (
            <>
              <SwitchRow label="They posted" value={edit.posted} onChange={(posted) => setEdit({ ...edit, posted })} />
              <FormField label="Link to the post">
                <TextField value={edit.postUrl} onChangeText={(postUrl) => setEdit({ ...edit, postUrl })} autoCapitalize="none" keyboardType="url" accessibilityLabel="Post link" />
              </FormField>
              <Text style={s.title}>Gifted products</Text>
              {edit.gifts.map((g, i) => (
                <InfoRow key={i} label={variantOptions.find((o) => o.id === g.variantId)?.label ?? 'Product'} value={`${g.quantity} · ${g.date}`} />
              ))}
              <PickField label="Gift a product (taken off stock as an influencer gift)" value={gift.variantId} options={variantOptions} onChange={(variantId) => setGift({ ...gift, variantId })} />
              <NumberField label="How many" value={gift.qty} integer onChange={(qty) => setGift({ ...gift, qty })} />
              <Button
                label="Record gift"
                variant="secondary"
                onPress={async () => {
                  if (!gift.variantId || !gift.qty) return setError('Choose the product and how many.');
                  const e = await adjustStock(gift.variantId, null, 'gift', -Math.abs(gift.qty), edit.name);
                  if (e) return setError(e);
                  setEdit({ ...edit, gifts: [...edit.gifts, { variantId: gift.variantId, quantity: gift.qty, date: todayKey() }] });
                  setGift({ variantId: null, qty: 1 });
                }}
              />
            </>
          ) : null}
          <FormField label="Notes">
            <TextField value={edit.notes} onChangeText={(notes) => setEdit({ ...edit, notes })} multiline accessibilityLabel="Notes" />
          </FormField>
          {error ? <Text style={s.danger}>{error}</Text> : null}
          <Button
            label="Save"
            onPress={async () => {
              const e = await savePartner(edit);
              setError(e);
              if (!e) {
                setEdit(null);
                reload();
              }
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </Card>
      ) : (
        <Button label={kind === 'influencer' ? 'Add influencer' : 'Add affiliate'} variant="secondary" onPress={() => setEdit({ ...blank, gifts: [] })} />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------

function Loyalty() {
  const [l, setL] = useState<LoyaltySettings | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      loadLoyalty().then(setL);
    }, []),
  );
  if (!l) return <ActivityIndicator color={C.accent} />;
  return (
    <Card title="Loyalty points">
      <SwitchRow label="Give loyalty points" hint="Customers earn points on every paid order (shown on their customer page)." value={l.enabled} onChange={(enabled) => setL({ ...l, enabled })} />
      <NumberField label="Points per $1 spent" value={l.pointsPerDollar} onChange={(n) => setL({ ...l, pointsPerDollar: n ?? 0 })} />
      <NumberField label="100 points are worth ($)" value={l.valuePer100} onChange={(n) => setL({ ...l, valuePer100: n ?? 0 })} />
      <Text style={s.small}>
        That’s {Math.round(l.pointsPerDollar * l.valuePer100 * 100) / 100}% back. Redeem points as a discount on their next order (manual orders), or with your store’s loyalty app.
      </Text>
      {message ? <Text style={s.muted}>{message}</Text> : null}
      <Button label="Save" onPress={async () => setMessage((await saveLoyalty(l)) ?? 'Saved.')} />
    </Card>
  );
}

function GiftCards() {
  const [list, setList] = useState<GiftCard[] | null>(null);
  const [draft, setDraft] = useState<{ code: string; value: number | null; email: string; expires: string; note: string } | null>(null);
  const [use, setUse] = useState<{ id: string; amount: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    loadGiftCards().then(setList);
  }, []);
  useFocusEffect(reload);
  return (
    <>
      <Text style={s.small}>Gift cards sold in NexGain (e.g. at markets). Shopify gift cards stay in Shopify for now (syncing them is coming soon).</Text>
      {draft ? (
        <Card title="New gift card">
          <FormField label="Code">
            <TextField value={draft.code} onChangeText={(code) => setDraft({ ...draft, code })} autoCapitalize="characters" accessibilityLabel="Code" />
          </FormField>
          <NumberField label="Value ($)" value={draft.value} onChange={(value) => setDraft({ ...draft, value })} />
          <FormField label="Customer email (optional)">
            <TextField value={draft.email} onChangeText={(email) => setDraft({ ...draft, email })} keyboardType="email-address" autoCapitalize="none" accessibilityLabel="Email" />
          </FormField>
          <FormField label="Expires (YYYY-MM-DD, optional)">
            <TextField value={draft.expires} onChangeText={(expires) => setDraft({ ...draft, expires })} accessibilityLabel="Expiry" />
          </FormField>
          {error ? <Text style={s.danger}>{error}</Text> : null}
          <Button
            label="Create gift card"
            onPress={async () => {
              const e = await createGiftCard({ code: draft.code, value: draft.value ?? 0, customerEmail: draft.email, expiresOn: draft.expires.trim() || null, note: draft.note });
              setError(e);
              if (!e) {
                setDraft(null);
                reload();
              }
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setDraft(null)} />
        </Card>
      ) : (
        <Button label="New gift card" variant="secondary" onPress={() => setDraft({ code: newGiftCode(), value: 50, email: '', expires: '', note: '' })} />
      )}
      {(list ?? []).map((g) => (
        <Card key={g.id}>
          <View style={s.row}>
            <View style={s.flex}>
              <Text style={s.title}>{g.code}</Text>
              <Text style={s.small}>
                {formatMoney(g.initialValue)} card{g.customerEmail ? ` · ${g.customerEmail}` : ''}
                {g.expiresOn ? ` · expires ${g.expiresOn}` : ''}
              </Text>
            </View>
            <Text style={s.title}>{formatMoney(g.balance)} left</Text>
          </View>
          {use?.id === g.id ? (
            <View style={styles.form}>
              <NumberField label="Amount used ($)" value={use.amount} onChange={(amount) => setUse({ ...use, amount })} />
              <Button
                label="Take it off the card"
                onPress={async () => {
                  const e = await changeGiftCard(g.id, -Math.abs(use.amount ?? 0), 'Used');
                  setError(e);
                  if (!e) {
                    setUse(null);
                    reload();
                  }
                }}
              />
            </View>
          ) : g.balance > 0 ? (
            <Pressable onPress={() => setUse({ id: g.id, amount: null })} accessibilityRole="button" hitSlop={6}>
              <Text style={styles.link}>Use some of it</Text>
            </Pressable>
          ) : null}
        </Card>
      ))}
      {error && !draft ? <Text style={s.danger}>{error}</Text> : null}
    </>
  );
}

const styles = StyleSheet.create({
  ok: { color: C.success, fontSize: 14, fontWeight: '600' },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  form: { gap: Spacing.two, paddingTop: Spacing.two },
});
