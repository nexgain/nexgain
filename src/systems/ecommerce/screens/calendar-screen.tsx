// NexGain E-commerce: Calendar & planning (More › Calendar; More › Content
// opens the Content tab).
//   Calendar: the next 60 days in one list: launches, sale events, content,
//     photoshoots, markets, supplier deliveries and deposits due, and the roster.
//   Sales: the big sale dates (Black Friday, Cyber Monday, Click Frenzy,
//     Christmas cut-off, Boxing Day, EOFY...) with a planner for each.
//   Launches / Content / Shoots: plans with checklists, products, captions
//     (AI help), discount codes, budgets and who's doing it.
//   Photos: the photo library (tag photos to products and plans).
import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Badge, Button, Card, EmptyState, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useEmployees } from '@/data/employees';
import { useShifts } from '@/data/shifts';
import { router } from '@/lib/nav';
import { useProducts } from '@/systems/retail/data/stock';

import { Chips, NumberField, PickField } from '../components/ec-form';
import { EcIcons, ecStyles as s, Pills } from '../components/ec-ui';
import { aiText } from '../data/ai-text';
import { writeForProduct } from '../data/customers';
import { blankPlan, fileUrl, marketEvents, photos, PLAN_KIND_LABEL, PLAN_STATUS_LABEL, planItems, saleEvents, uploadFile, type MarketEvent, type Photo, type PlanItem, type PlanKind, type PlanStatus } from '../data/planning';
import { isOpenPo, usePurchasing } from '../data/purchasing';
import { dayKey } from '../data/reports';

type Tab = 'calendar' | 'sales' | 'launch' | 'content' | 'photoshoot' | 'photos';
const TABS: { id: Tab; label: string }[] = [
  { id: 'calendar', label: 'Calendar' },
  { id: 'sales', label: 'Sale events' },
  { id: 'launch', label: 'Launches' },
  { id: 'content', label: 'Content' },
  { id: 'photoshoot', label: 'Photoshoots' },
  { id: 'photos', label: 'Photos' },
];
const PLATFORMS = ['instagram', 'tiktok', 'facebook', 'email', 'blog', 'other'].map((id) => ({ id, label: id === 'tiktok' ? 'TikTok' : id[0].toUpperCase() + id.slice(1) }));
const isDate = (t: string) => /^\d{4}-\d{2}-\d{2}$/.test(t);
const nice = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });

export function EcommerceCalendarScreen({ start }: { start?: Tab }) {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === params.tab) ? (params.tab as Tab) : (start ?? 'calendar'));
  const [plans, setPlans] = useState<PlanItem[] | null>(null);
  const [markets, setMarkets] = useState<MarketEvent[]>([]);
  const [edit, setEdit] = useState<PlanItem | null>(null);
  const reload = useCallback(() => {
    planItems.load().then(setPlans);
    marketEvents.load().then(setMarkets);
  }, []);
  useFocusEffect(reload);
  const today = dayKey(new Date());
  const kindTab = tab === 'launch' || tab === 'content' || tab === 'photoshoot' ? (tab as PlanKind) : null;

  return (
    <OwnerScreen>
      <PageHeader title={tab === 'content' ? 'Content' : 'Calendar'} subtitle="Launches, sales, content, deliveries and markets." onBack={() => goBack('/ecommerce/menu' as never)} />
      <Pills
        options={TABS}
        value={tab}
        onChange={(t) => {
          setTab(t);
          setEdit(null);
        }}
      />
      {edit ? (
        <PlanEditor
          plan={edit}
          onDone={() => {
            setEdit(null);
            reload();
          }}
        />
      ) : null}
      {plans === null ? <ActivityIndicator color={C.accent} /> : null}
      {!edit && plans && tab === 'calendar' ? <CalendarList plans={plans} markets={markets} today={today} onOpen={setEdit} /> : null}
      {!edit && plans && tab === 'sales' ? <SalesTab plans={plans} today={today} onOpen={setEdit} /> : null}
      {!edit && plans && kindTab ? (
        <>
          <Button label={`New ${PLAN_KIND_LABEL[kindTab].toLowerCase()}`} onPress={() => setEdit(blankPlan(kindTab, today))} />
          <PlanList list={plans.filter((p) => p.kind === kindTab)} onOpen={setEdit} empty={`No ${PLAN_KIND_LABEL[kindTab].toLowerCase()} plans yet.`} />
        </>
      ) : null}
      {!edit && tab === 'photos' ? <PhotoLibrary /> : null}
    </OwnerScreen>
  );
}

type Entry = { date: string; title: string; detail: string; tone: 'info' | 'warning' | 'neutral' | 'success'; onPress?: () => void };

function CalendarList({ plans, markets, today, onOpen }: { plans: PlanItem[]; markets: MarketEvent[]; today: string; onOpen: (p: PlanItem) => void }) {
  const purchasing = usePurchasing();
  const shifts = useShifts();
  const employees = useEmployees();
  const end = (() => {
    const d = new Date(`${today}T12:00:00`);
    d.setDate(d.getDate() + 60);
    return dayKey(d);
  })();
  const inWindow = (d: string | null | undefined) => !!d && d >= today && d <= end;
  const year = Number(today.slice(0, 4));
  const entries: Entry[] = [
    ...plans.filter((p) => p.status !== 'cancelled' && (inWindow(p.startsOn) || (p.startsOn < today && (p.endsOn ?? '') >= today))).map((p) => ({ date: p.startsOn < today ? today : p.startsOn, title: p.title, detail: `${PLAN_KIND_LABEL[p.kind]} · ${PLAN_STATUS_LABEL[p.status]}`, tone: 'info' as const, onPress: () => onOpen(p) })),
    ...[...saleEvents(year), ...saleEvents(year + 1)].filter((e) => inWindow(e.date)).map((e) => ({ date: e.date, title: e.title, detail: 'Sale event', tone: 'warning' as const })),
    ...markets.filter((m) => m.status !== 'cancelled' && inWindow(m.startsOn)).map((m) => ({ date: m.startsOn, title: m.name, detail: `Market${m.venue ? ` · ${m.venue}` : ''}`, tone: 'success' as const, onPress: () => router.navigate('/ecommerce/events' as never) })),
    ...purchasing.orders
      .filter((po) => inWindow(po.expectedDate) && isOpenPo(po.status))
      .map((po) => ({ date: po.expectedDate!, title: `Delivery: ${po.number}`, detail: 'Supplier delivery due', tone: 'neutral' as const, onPress: () => router.navigate(`/ecommerce/purchase-order/${po.id}` as never) })),
    ...purchasing.orders.flatMap((po) =>
      po.payments
        .filter((p) => !p.paidAt && inWindow(p.dueDate))
        .map((p) => ({ date: p.dueDate!, title: `${p.kind === 'deposit' ? 'Deposit' : 'Payment'} due: ${po.number}`, detail: `${po.currency} ${p.amount.toFixed(2)}`, tone: 'warning' as const, onPress: () => router.navigate(`/ecommerce/purchase-order/${po.id}` as never) })),
    ),
    ...shifts
      .filter((x) => inWindow(x.date))
      .map((x) => {
        const who = x.employeeIds.map((id) => employees.find((emp) => emp.id === id)?.firstName).filter(Boolean);
        return { date: x.date, title: `Shift ${x.start}–${x.end}`, detail: `Roster${who.length ? ` · ${who.join(', ')}` : ''}`, tone: 'neutral' as const, onPress: () => router.navigate('/ecommerce/roster' as never) };
      }),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const days = [...new Set(entries.map((e) => e.date))];
  if (!entries.length)
    return (
      <Card>
        <EmptyState icon={EcIcons.box} message="Nothing in the next 60 days. Plan a launch, a sale or some content." />
      </Card>
    );
  return (
    <>
      {days.map((d) => (
        <Card key={d} title={d === today ? `Today · ${nice(d)}` : nice(d)}>
          {entries
            .filter((e) => e.date === d)
            .map((e, i) => (
              <Pressable key={`${e.title}${i}`} onPress={e.onPress} disabled={!e.onPress} accessibilityRole={e.onPress ? 'button' : undefined} style={({ pressed }) => [s.row, pressed && s.pressed]}>
                <View style={s.flex}>
                  <Text style={s.title}>{e.title}</Text>
                  <Text style={s.small}>{e.detail}</Text>
                </View>
                <Badge label={e.detail.split(' · ')[0]} tone={e.tone} />
              </Pressable>
            ))}
        </Card>
      ))}
    </>
  );
}

function SalesTab({ plans, today, onOpen }: { plans: PlanItem[]; today: string; onOpen: (p: PlanItem) => void }) {
  const year = Number(today.slice(0, 4));
  const events = [...saleEvents(year), ...saleEvents(year + 1)].filter((e) => e.date >= today).slice(0, 12);
  return (
    <>
      <Button label="Plan my own sale" onPress={() => onOpen({ ...blankPlan('sale', today), title: 'Sale' })} />
      {events.map((e) => {
        const planned = plans.find((p) => p.kind === 'sale' && p.title === e.title && p.startsOn.slice(0, 4) === e.date.slice(0, 4));
        const start = (() => {
          const d = new Date(`${e.date}T12:00:00`);
          d.setDate(d.getDate() - 1);
          return dayKey(d);
        })();
        return (
          <Card key={`${e.id}${e.date}`}>
            <View style={s.row}>
              <View style={s.flex}>
                <Text style={s.title}>{e.title}</Text>
                <Text style={s.small}>{nice(e.date)}</Text>
              </View>
              {planned ? <Badge label={PLAN_STATUS_LABEL[planned.status]} tone="success" /> : null}
            </View>
            <Text style={s.muted}>{e.note}</Text>
            <Button label={planned ? 'Open plan' : 'Plan it'} variant="secondary" onPress={() => onOpen(planned ?? { ...blankPlan('sale', start), title: e.title, endsOn: e.date })} />
          </Card>
        );
      })}
      <PlanList list={plans.filter((p) => p.kind === 'sale')} onOpen={onOpen} empty="" />
    </>
  );
}

function PlanList({ list, onOpen, empty }: { list: PlanItem[]; onOpen: (p: PlanItem) => void; empty: string }) {
  if (!list.length) return empty ? <Text style={s.muted}>{empty}</Text> : null;
  return (
    <View style={s.listCard}>
      {list.map((p, i) => {
        const done = p.checklist.filter((c) => c.done).length;
        return (
          <Pressable key={p.id} onPress={() => onOpen(p)} accessibilityRole="button" style={({ pressed }) => [s.row, { paddingVertical: 12 }, i > 0 && s.divider, pressed && s.pressed]}>
            <View style={s.flex}>
              <Text style={s.title}>{p.title}</Text>
              <Text style={s.small}>
                {nice(p.startsOn)}
                {p.endsOn && p.endsOn !== p.startsOn ? ` – ${nice(p.endsOn)}` : ''}
                {p.platform ? ` · ${p.platform}` : ''}
                {p.checklist.length ? ` · ${done}/${p.checklist.length} done` : ''}
              </Text>
            </View>
            <Badge label={PLAN_STATUS_LABEL[p.status]} tone={p.status === 'done' ? 'success' : p.status === 'idea' ? 'neutral' : 'info'} />
          </Pressable>
        );
      })}
    </View>
  );
}

function PlanEditor({ plan, onDone }: { plan: PlanItem; onDone: () => void }) {
  const products = useProducts();
  const employees = useEmployees();
  const [p, setP] = useState(plan);
  const [newStep, setNewStep] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const set = (c: Partial<PlanItem>) => setP((x) => ({ ...x, ...c }));
  const productName = (id: string) => products.find((x) => x.id === id)?.name ?? 'Product';
  return (
    <Card title={`${p.id ? '' : 'New '}${PLAN_KIND_LABEL[p.kind].toLowerCase()}`}>
      <FormField label="Name">
        <TextField value={p.title} onChangeText={(title) => set({ title })} accessibilityLabel="Name" />
      </FormField>
      <FormField label={p.kind === 'content' ? 'Post date (YYYY-MM-DD)' : 'Start (YYYY-MM-DD)'}>
        <TextField value={p.startsOn} onChangeText={(startsOn) => set({ startsOn })} accessibilityLabel="Start date" />
      </FormField>
      {p.kind === 'sale' || p.kind === 'launch' ? (
        <FormField label="Ends (optional)">
          <TextField value={p.endsOn ?? ''} onChangeText={(t) => set({ endsOn: t || null })} accessibilityLabel="End date" />
        </FormField>
      ) : null}
      <Chips options={(Object.keys(PLAN_STATUS_LABEL) as PlanStatus[]).map((id) => ({ id, label: PLAN_STATUS_LABEL[id] }))} value={p.status} onChange={(status) => set({ status: status as PlanStatus })} />
      {p.kind === 'content' ? <Chips options={PLATFORMS} value={p.platform} onChange={(platform) => set({ platform })} /> : null}
      <PickField label="Products" value={null} options={products.filter((x) => !x.archived && !p.productIds.includes(x.id)).map((x) => ({ id: x.id, label: x.name }))} onChange={(id) => id && set({ productIds: [...p.productIds, id] })} placeholder="Add a product…" />
      {p.productIds.map((id) => (
        <Pressable key={id} onPress={() => set({ productIds: p.productIds.filter((x) => x !== id) })} accessibilityRole="button" accessibilityLabel={`Remove ${productName(id)}`}>
          <Text style={s.body}>• {productName(id)} ✕</Text>
        </Pressable>
      ))}
      {p.kind === 'sale' ? (
        <FormField label="Discount code (create it in Marketing › Discounts)">
          <TextField value={p.discountCode} onChangeText={(discountCode) => set({ discountCode: discountCode.toUpperCase() })} autoCapitalize="characters" accessibilityLabel="Discount code" />
        </FormField>
      ) : null}
      {p.kind === 'photoshoot' ? (
        <FormField label="Location">
          <TextField value={p.location} onChangeText={(location) => set({ location })} accessibilityLabel="Location" />
        </FormField>
      ) : null}
      {p.kind === 'content' || p.kind === 'launch' ? (
        <>
          <FormField label="Caption / post text">
            <TextField value={p.caption} onChangeText={(caption) => set({ caption })} multiline accessibilityLabel="Caption" />
          </FormField>
          <Button
            label={busy ? 'Writing…' : 'AI write a caption'}
            variant="secondary"
            disabled={busy}
            onPress={async () => {
              setBusy(true);
              const r = p.productIds[0] ? await writeForProduct(p.productIds[0], 'caption', `${p.title}. ${p.notes}`) : await aiText({ kind: 'caption', notes: `${p.title}. ${p.notes}` });
              setBusy(false);
              const text = 'data' in r ? r.data?.text : r.text;
              if (r.error) setMsg(r.error);
              else set({ caption: text ?? '' });
            }}
          />
        </>
      ) : null}
      <NumberField label="Budget (optional)" value={p.budget} onChange={(budget) => set({ budget })} />
      <PickField label="Who’s doing it" value={p.assigneeId} options={employees.map((e) => ({ id: e.id, label: `${e.firstName} ${e.lastName}` }))} onChange={(assigneeId) => set({ assigneeId })} allowNone="Me" />
      <Text style={s.section}>Checklist</Text>
      {p.checklist.map((c, i) => (
        <Pressable
          key={`${c.text}${i}`}
          onPress={() => set({ checklist: p.checklist.map((x, n) => (n === i ? { ...x, done: !x.done } : x)) })}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: c.done }}
          style={s.row}>
          <Icon name={c.done ? OwnerIcons.check : { ios: 'circle', android: 'radio_button_unchecked', web: 'radio_button_unchecked' }} color={c.done ? C.success : C.textSecondary} size={20} />
          <Text style={[s.body, s.flex, c.done && styles.done]}>{c.text}</Text>
        </Pressable>
      ))}
      <View style={s.row}>
        <View style={s.flex}>
          <TextField value={newStep} onChangeText={setNewStep} placeholder="Add a step" accessibilityLabel="Add a step" />
        </View>
        <Button
          label="Add"
          variant="secondary"
          onPress={() => {
            if (!newStep.trim()) return;
            set({ checklist: [...p.checklist, { text: newStep.trim(), done: false }] });
            setNewStep('');
          }}
        />
      </View>
      {p.kind === 'sale' || p.kind === 'launch' ? (
        <Button
          label={busy ? 'Thinking…' : `AI plan this ${p.kind === 'sale' ? 'sale' : 'launch'}`}
          variant="secondary"
          disabled={busy}
          onPress={async () => {
            setBusy(true);
            const r = await aiText({ kind: p.kind === 'sale' ? 'sale_plan' : 'launch_plan', notes: `${p.title} starting ${p.startsOn}. Products: ${p.productIds.map(productName).join(', ') || 'not chosen yet'}. Discount: ${p.discountCode || 'none yet'}. Budget: ${p.budget ?? 'not set'}. ${p.notes}` });
            setBusy(false);
            if (r.error) setMsg(r.error);
            else set({ notes: `${p.notes ? `${p.notes}\n\n` : ''}${r.text}` });
          }}
        />
      ) : null}
      <FormField label="Notes">
        <TextField value={p.notes} onChangeText={(notes) => set({ notes })} multiline accessibilityLabel="Notes" />
      </FormField>
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
      <Button
        label="Save"
        onPress={async () => {
          if (!p.title.trim()) return setMsg('Give it a name.');
          if (!isDate(p.startsOn) || (p.endsOn && !isDate(p.endsOn))) return setMsg('Enter dates as YYYY-MM-DD.');
          const r = await planItems.save(p);
          if ('error' in r) return setMsg(r.error);
          onDone();
        }}
      />
      {p.id ? (
        <Button
          label="Delete"
          variant="secondary"
          onPress={async () => {
            await planItems.remove(p.id!);
            onDone();
          }}
        />
      ) : null}
      <Button label="Cancel" variant="secondary" onPress={onDone} />
    </Card>
  );
}

function PhotoLibrary() {
  const products = useProducts();
  const [list, setList] = useState<Photo[] | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const [open, setOpen] = useState<Photo | null>(null);
  const reload = useCallback(() => {
    photos.load().then(setList);
  }, []);
  useFocusEffect(reload);
  useEffect(() => {
    let live = true;
    (async () => {
      const next: Record<string, string> = {};
      for (const p of (list ?? []).slice(0, 60)) {
        const u = await fileUrl(p.path);
        if (u) next[p.path] = u;
      }
      if (live) setUrls(next);
    })();
    return () => {
      live = false;
    };
  }, [list]);
  const shown = (list ?? []).filter((p) => !filter || p.productId === filter);
  return (
    <>
      <Button
        label={busy ? 'Uploading…' : 'Add photos'}
        disabled={busy}
        onPress={async () => {
          const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, allowsMultipleSelection: true, selectionLimit: 20 });
          if (r.canceled) return;
          setBusy(true);
          try {
            for (const a of r.assets) {
              const path = await uploadFile(a.uri, 'photos', 'image/jpeg', 'jpg');
              const saved = await photos.save({ id: null, path, productId: filter, planItemId: null, tags: [], caption: '' });
              if ('error' in saved) throw new Error(saved.error);
            }
            setMsg(null);
          } catch (e) {
            setMsg(e instanceof Error ? e.message : 'Couldn’t upload.');
          }
          setBusy(false);
          reload();
        }}
      />
      <PickField label="Show photos of" value={filter} options={products.filter((x) => !x.archived).map((x) => ({ id: x.id, label: x.name }))} onChange={setFilter} allowNone="All photos" />
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
      {open ? (
        <Card>
          {urls[open.path] ? <Image source={{ uri: urls[open.path] }} style={styles.big} contentFit="contain" /> : null}
          <PickField label="Product" value={open.productId} options={products.map((x) => ({ id: x.id, label: x.name }))} onChange={(productId) => setOpen({ ...open, productId })} allowNone="None" />
          <FormField label="Tags (comma separated, e.g. lifestyle, flat lay)">
            <TextField value={open.tags.join(', ')} onChangeText={(t) => setOpen({ ...open, tags: t.split(',').map((x) => x.trim()).filter(Boolean) })} accessibilityLabel="Tags" />
          </FormField>
          <Button
            label="Save"
            onPress={async () => {
              await photos.save(open);
              setOpen(null);
              reload();
            }}
          />
          <Button
            label="Delete photo"
            variant="secondary"
            onPress={async () => {
              await photos.remove(open.id!);
              setOpen(null);
              reload();
            }}
          />
          <Button label="Close" variant="secondary" onPress={() => setOpen(null)} />
        </Card>
      ) : null}
      {list === null ? <ActivityIndicator color={C.accent} /> : null}
      {list && shown.length === 0 ? <Text style={s.muted}>No photos yet. Add product shots, lifestyle photos and content here so they’re all in one place.</Text> : null}
      <View style={styles.grid}>
        {shown.map((p) => (
          <Pressable key={p.id} onPress={() => setOpen(p)} accessibilityRole="button" accessibilityLabel={`Photo${p.tags.length ? `: ${p.tags.join(', ')}` : ''}`} style={styles.cell}>
            {urls[p.path] ? <Image source={{ uri: urls[p.path] }} style={styles.img} contentFit="cover" /> : <View style={[styles.img, styles.ph]} />}
          </Pressable>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  done: { textDecorationLine: 'line-through', color: C.textSecondary },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  cell: { width: '31%', aspectRatio: 1 },
  img: { width: '100%', height: '100%', borderRadius: Radius.medium },
  ph: { backgroundColor: C.neutralSoft },
  big: { width: '100%', height: 280, borderRadius: Radius.medium },
});
