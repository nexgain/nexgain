// NexGain E-commerce: the team member's own pages (part 8).
//   Home: clock in / out, today's shift, my tasks, orders waiting to pack,
//     the team inbox button, links to what they're allowed to use.
//   Stock: products and stock per location; adjust counts (if allowed);
//     receive supplier deliveries (Receiving).
//   Tasks & SOPs: my tasks (tick off), how-to guides and shared documents.
//   Team areas (More): Reviews, Content plans, Best sellers, Discount codes,
//     Suppliers & deliveries, each only if allowed.
// The database decides what each person can read (supabase/migrations/20270107000000_ec_team.sql).
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { InboxButton } from '@/components/messages/parts';
import { FormField, TextField } from '@/components/owner/form';
import { ActionRow, Badge, Button, Card, EmptyState, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { clockIn, clockOut, useClockSessions } from '@/data/clock-records';
import { useCurrentEmployee } from '@/data/current-employee';
import { employeeNotifications, useNotifications } from '@/data/notifications';
import { hoursInPeriod } from '@/data/payroll';
import { useShifts } from '@/data/shifts';
import { router } from '@/lib/nav';
import { supabase } from '@/lib/supabase';
import { useProducts, useStockLevels, variantStock } from '@/systems/retail/data/stock';

import { Chips, InfoRow, NumberField, PickField } from '../components/ec-form';
import { EcIcons, ecStyles as s, Tile, Tiles } from '../components/ec-ui';
import { adjustStock, useCatalog } from '../data/catalog';
import { documents, fileUrl, planItems, PLAN_KIND_LABEL, sops, type EcDocument, type PlanItem, type Sop, type Task } from '../data/planning';
import { dayKey } from '../data/reports';
import { loadPackQueue, setMyTask, staffBestSellers, staffReviewReply, useMyPermissions, type Permissions } from '../data/team';
import { variantName } from './stock-screen';

const go = (path: string) => () => router.navigate(path as never);

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function useMyTasks() {
  const meId = useCurrentEmployee()?.id ?? null;
  const [list, setList] = useState<Task[] | null>(null);
  const reload = useCallback(() => {
    if (!meId) return;
    supabase
      .from('ec_tasks')
      .select('*')
      .eq('assignee_id', meId)
      .order('due_on')
      .then(({ data }) =>
        setList(
          ((data ?? []) as Record<string, unknown>[]).map((r) => ({
            id: String(r.id),
            title: String(r.title),
            notes: String(r.notes ?? ''),
            dueOn: (r.due_on as string | null) ?? null,
            assigneeId: (r.assignee_id as string | null) ?? null,
            status: r.status as Task['status'],
            priority: r.priority as Task['priority'],
            sopId: (r.sop_id as string | null) ?? null,
            repeat: r.repeat as Task['repeat'],
            doneAt: (r.done_at as string | null) ?? null,
          })),
        ),
      );
  }, [meId]);
  useFocusEffect(reload);
  return [list, reload] as const;
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

export function StaffHomeScreen() {
  const me = useCurrentEmployee();
  const business = useBusiness();
  const perms = useMyPermissions();
  const now = useNow();
  const shifts = useShifts();
  const sessions = useClockSessions().filter((x) => x.employeeId === me?.id);
  const [tasks, reloadTasks] = useMyTasks();
  const [waiting, setWaiting] = useState<{ toPack: number; express: number; packedToday: number } | null>(null);
  const canPack = !!perms && (perms.pack_orders || perms.view_orders);
  useFocusEffect(
    useCallback(() => {
      if (!canPack) return;
      loadPackQueue().then((q) => {
        if ('error' in q) return;
        const open = q.orders.filter((o) => o.status !== 'packed');
        setWaiting({ toPack: open.length, express: open.filter((o) => o.priority).length, packedToday: q.packedTodayByMe });
      });
    }, [canPack]),
  );
  const today = dayKey(now);
  const current = sessions.at(-1)?.end === null ? sessions.at(-1) : undefined;
  const worked = me ? hoursInPeriod(sessions, me.id, { start: new Date(now.getFullYear(), now.getMonth(), now.getDate()), end: now }, now) : 0;
  const myShift = shifts.filter((x) => x.date >= today && me && x.employeeIds.includes(me.id)).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))[0];
  const due = (tasks ?? []).filter((t) => t.status !== 'done' && (!t.dueOn || t.dueOn <= today));
  const hour = now.getHours();
  const unread = employeeNotifications(useNotifications(), me?.id ?? null).filter((n) => !n.read).length;

  return (
    <OwnerScreen>
      <PageHeader title={`${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}${me?.firstName ? `, ${me.firstName}` : ''}`} subtitle={business?.businessName ?? ''} right={<InboxButton />} />
      <Card>
        <Text style={s.title}>{current ? 'You’re clocked in' : 'Not clocked in'}</Text>
        <Text style={s.muted}>
          {current ? `Since ${current.start.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ` : ''}Today: {Math.floor(worked)}h {Math.round((worked % 1) * 60)}m
        </Text>
        <Pressable
          onPress={() => (current ? clockOut(me?.id ?? null, new Date()) : clockIn(me?.id ?? null, new Date()))}
          accessibilityRole="button"
          style={({ pressed }) => [styles.clock, { backgroundColor: current ? C.danger : C.accent }, pressed && s.pressed]}>
          <Text style={styles.clockText}>{current ? 'Clock out' : 'Clock in'}</Text>
        </Pressable>
      </Card>
      <Card title={myShift?.date === today ? 'Today’s shift' : 'Next shift'}>
        {myShift ? (
          <Text style={s.body}>
            {myShift.date === today ? 'Today' : new Date(`${myShift.date}T12:00:00`).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'short' })}, {myShift.start}–{myShift.end}
            {myShift.location ? ` · ${myShift.location}` : ''}
          </Text>
        ) : (
          <Text style={s.muted}>No shifts on the roster.</Text>
        )}
        <Button label="Schedule & hours" variant="secondary" onPress={go('/ecommerce/my-roster')} />
      </Card>
      {canPack && waiting ? (
        <Tiles columns={3}>
          <Tile label="Orders waiting" value={String(waiting.toPack)} onPress={go('/ecommerce/packing')} />
          <Tile label="Express" value={String(waiting.express)} warn={waiting.express > 0} onPress={go('/ecommerce/packing')} />
          <Tile label="You packed today" value={String(waiting.packedToday)} />
        </Tiles>
      ) : null}
      <Card title="My tasks">
        {tasks === null ? <ActivityIndicator color={C.accent} /> : null}
        {tasks && due.length === 0 ? <Text style={s.muted}>Nothing due. Nice work.</Text> : null}
        {due.slice(0, 6).map((t) => (
          <TaskRow key={t.id} t={t} today={today} onChange={reloadTasks} />
        ))}
        <Button label="All tasks & how-tos" variant="secondary" onPress={go('/ecommerce/my-tasks')} />
      </Card>
      {perms?.reply_customers ? <Button label="Customer inbox" variant="secondary" onPress={go('/ecommerce/customer-messages')} /> : null}
      <Button label={unread ? `Notifications (${unread} new)` : 'Notifications'} variant="secondary" onPress={go('/ecommerce/notifications')} />
      <StaffAreaLinks />
    </OwnerScreen>
  );
}

function TaskRow({ t, today, onChange }: { t: Task; today: string; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Pressable
      onPress={async () => {
        setBusy(true);
        await setMyTask(t.id!, t.status === 'done' ? 'todo' : 'done');
        setBusy(false);
        onChange();
      }}
      disabled={busy}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: t.status === 'done' }}
      accessibilityLabel={t.title}
      style={[s.row, { paddingVertical: 6 }]}>
      <Icon name={t.status === 'done' ? OwnerIcons.check : { ios: 'circle', android: 'radio_button_unchecked', web: 'radio_button_unchecked' }} color={t.status === 'done' ? C.success : C.textSecondary} size={22} />
      <View style={s.flex}>
        <Text style={[s.title, t.status === 'done' && styles.done]}>{t.title}</Text>
        <Text style={[s.small, t.status !== 'done' && t.dueOn && t.dueOn < today && s.danger]}>
          {t.dueOn ? `Due ${t.dueOn}` : 'No due date'}
          {t.repeat !== 'none' ? ` · ${t.repeat}` : ''}
          {t.notes ? ` · ${t.notes}` : ''}
        </Text>
      </View>
      {t.priority === 'high' ? <Badge label="Urgent" tone="danger" /> : null}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Stock
// ---------------------------------------------------------------------------

export function StaffStockScreen() {
  const perms = useMyPermissions();
  const products = useProducts();
  const levels = useStockLevels();
  const catalog = useCatalog();
  const [q, setQ] = useState('');
  const [adjust, setAdjust] = useState<{ variantId: string; storeId: string | null; change: number | null; reason: 'count' | 'damaged' | 'found' } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = products
    .filter((p) => !p.archived)
    .flatMap((p) => p.variants.map((v) => ({ p, v, label: variantName(p, v.id) })))
    .filter((r) => words.every((w) => `${r.label} ${r.v.sku} ${r.p.sku} ${r.v.barcode} ${r.p.barcode}`.toLowerCase().includes(w)))
    .slice(0, 80);
  if (perms && !perms.view_stock)
    return (
      <OwnerScreen>
        <PageHeader title="Stock" />
        <Text style={s.muted}>You don’t have access to stock. Ask the owner.</Text>
      </OwnerScreen>
    );
  return (
    <OwnerScreen>
      <PageHeader title="Stock" subtitle="Stock in each location." />
      <View style={s.search}>
        <Icon name={EcIcons.search} color={C.textSecondary} size={16} />
        <TextInput value={q} onChangeText={setQ} placeholder="Search name, SKU or barcode" placeholderTextColor={C.textSecondary} style={s.searchInput} accessibilityLabel="Search stock" autoCorrect={false} />
      </View>
      {perms?.receiving ? <Button label="Receive a delivery" variant="secondary" onPress={go('/ecommerce/team-areas?area=deliveries')} /> : null}
      {adjust ? (
        <Card title="Change stock">
          <Text style={s.body}>{rows.find((r) => r.v.id === adjust.variantId)?.label}</Text>
          <PickField label="Location" value={adjust.storeId} options={catalog.locations.map((l) => ({ id: l.id, label: l.name }))} onChange={(storeId) => setAdjust({ ...adjust, storeId })} />
          <Chips
            options={[
              { id: 'count', label: 'Recount' },
              { id: 'damaged', label: 'Damaged' },
              { id: 'found', label: 'Found' },
            ]}
            value={adjust.reason}
            onChange={(reason) => setAdjust({ ...adjust, reason: reason as 'count' | 'damaged' | 'found' })}
          />
          <NumberField label={adjust.reason === 'damaged' ? 'How many damaged' : adjust.reason === 'found' ? 'How many found' : 'Change (+ or −)'} value={adjust.change} integer onChange={(change) => setAdjust({ ...adjust, change })} />
          <Button
            label="Save"
            onPress={async () => {
              if (!adjust.change) return setMsg('Enter how many.');
              const n = adjust.reason === 'damaged' ? -Math.abs(adjust.change) : adjust.reason === 'found' ? Math.abs(adjust.change) : adjust.change;
              const e = await adjustStock(adjust.variantId, adjust.storeId, adjust.reason === 'damaged' ? 'damaged' : 'stocktake', n, 'By team member');
              setMsg(e ?? 'Saved.');
              if (!e) setAdjust(null);
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setAdjust(null)} />
        </Card>
      ) : null}
      {msg ? <Text style={msg === 'Saved.' ? s.body : s.danger}>{msg}</Text> : null}
      {products.length === 0 ? <ActivityIndicator color={C.accent} /> : null}
      <View style={s.listCard}>
        {rows.map((r, i) => {
          const total = variantStock(levels, r.v.id);
          return (
            <Pressable
              key={r.v.id}
              disabled={!perms?.edit_products}
              onPress={() => setAdjust({ variantId: r.v.id, storeId: catalog.locations[0]?.id ?? null, change: null, reason: 'count' })}
              accessibilityRole={perms?.edit_products ? 'button' : undefined}
              style={[s.row, { paddingVertical: 10 }, i > 0 && s.divider]}>
              <View style={s.flex}>
                <Text style={s.title}>{r.label}</Text>
                <Text style={s.small}>
                  {r.v.sku || r.p.sku}
                  {catalog.locations.length > 1
                    ? ` · ${catalog.locations
                        .map((l) => `${l.name} ${variantStock(levels, r.v.id, l.id)}`)
                        .filter((x) => !x.endsWith(' 0'))
                        .join(', ')}`
                    : ''}
                </Text>
              </View>
              <Text style={[s.title, total <= r.p.lowStockLevel && s.warn]}>{total}</Text>
            </Pressable>
          );
        })}
      </View>
      {perms?.edit_products ? <Text style={s.small}>Tap an item to recount or record damage.</Text> : null}
    </OwnerScreen>
  );
}

// ---------------------------------------------------------------------------
// Tasks & SOPs
// ---------------------------------------------------------------------------

export function StaffTasksScreen() {
  const [tasks, reload] = useMyTasks();
  const [guides, setGuides] = useState<Sop[]>([]);
  const [docs, setDocs] = useState<EcDocument[]>([]);
  const [openSop, setOpenSop] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  useFocusEffect(
    useCallback(() => {
      sops.load().then(setGuides);
      documents.load().then(setDocs);
    }, []),
  );
  const today = dayKey(new Date());
  const shown = (tasks ?? []).filter((t) => showDone || t.status !== 'done');
  return (
    <OwnerScreen>
      <PageHeader title="Tasks & SOPs" subtitle="Your to-dos and how-tos." />
      <Card title="My tasks">
        {tasks === null ? <ActivityIndicator color={C.accent} /> : null}
        {tasks && shown.length === 0 ? <Text style={s.muted}>No tasks.</Text> : null}
        {shown.map((t) => (
          <View key={t.id}>
            <TaskRow t={t} today={today} onChange={reload} />
            {t.sopId && guides.find((g) => g.id === t.sopId) ? (
              <Text style={[s.small, { color: C.accent }]} onPress={() => setOpenSop(t.sopId)}>
                How to: {guides.find((g) => g.id === t.sopId)?.title}
              </Text>
            ) : null}
          </View>
        ))}
        <Text style={[s.small, { color: C.accent }]} onPress={() => setShowDone(!showDone)}>
          {showDone ? 'Hide done tasks' : 'Show done tasks'}
        </Text>
      </Card>
      <Text style={s.section}>How-to guides (SOPs)</Text>
      {guides.length === 0 ? <Text style={s.muted}>No guides shared yet.</Text> : null}
      {guides.map((g) => (
        <Card key={g.id}>
          <Pressable onPress={() => setOpenSop(openSop === g.id ? null : g.id)} accessibilityRole="button" style={s.row}>
            <Text style={[s.title, s.flex]}>{g.title}</Text>
            {g.category ? <Badge label={g.category} tone="neutral" /> : null}
          </Pressable>
          {openSop === g.id
            ? g.steps.map((step, i) => (
                <Text key={`${i}${step}`} style={s.body}>
                  {i + 1}. {step}
                </Text>
              ))
            : null}
        </Card>
      ))}
      {docs.length ? <Text style={s.section}>Documents</Text> : null}
      {docs.map((d) => (
        <Card key={d.id}>
          <Text style={s.title}>{d.title}</Text>
          {d.body ? (
            <Text style={s.body} numberOfLines={openSop === d.id ? undefined : 4} onPress={() => setOpenSop(openSop === d.id ? null : d.id)}>
              {d.body}
            </Text>
          ) : null}
          {d.filePath ? (
            <Button
              label="Open file"
              variant="secondary"
              onPress={async () => {
                const u = await fileUrl(d.filePath!);
                if (u) Linking.openURL(u);
              }}
            />
          ) : null}
        </Card>
      ))}
    </OwnerScreen>
  );
}

// ---------------------------------------------------------------------------
// Team areas (More): reviews, content, best sellers, discount codes, suppliers & deliveries
// ---------------------------------------------------------------------------

type Area = 'reviews' | 'content' | 'sellers' | 'discounts' | 'deliveries';
const AREA_TITLE: Record<Area, string> = { reviews: 'Reviews', content: 'Content plans', sellers: 'Best sellers', discounts: 'Discount codes', deliveries: 'Suppliers & deliveries' };
const AREA_PERMISSION: Record<Area, (p: Permissions) => boolean> = {
  reviews: (p) => p.reviews || p.reply_customers,
  content: (p) => p.content,
  sellers: (p) => p.analytics,
  discounts: (p) => p.marketing,
  deliveries: (p) => p.suppliers || p.receiving,
};

/** The links to the areas this person may use (for the More tab). */
export function StaffAreaLinks() {
  const perms = useMyPermissions();
  if (!perms) return null;
  const areas = (Object.keys(AREA_TITLE) as Area[]).filter((a) => AREA_PERMISSION[a](perms));
  if (!areas.length) return null;
  return (
    <Card title="Team areas">
      {areas.map((a, i) => (
        <ActionRow key={a} icon={EcIcons.box} label={AREA_TITLE[a]} onPress={go(`/ecommerce/team-areas?area=${a}`)} showDivider={i > 0} />
      ))}
    </Card>
  );
}

export function StaffAreaScreen({ area }: { area: string }) {
  const a = (area in AREA_TITLE ? area : 'reviews') as Area;
  const perms = useMyPermissions();
  return (
    <OwnerScreen>
      <PageHeader title={AREA_TITLE[a]} onBack={() => router.back()} />
      {!perms ? <ActivityIndicator color={C.accent} /> : !AREA_PERMISSION[a](perms) ? <Text style={s.muted}>You don’t have access to this. Ask the owner.</Text> : null}
      {perms && AREA_PERMISSION[a](perms) ? (
        <>
          {a === 'reviews' ? <StaffReviews /> : null}
          {a === 'content' ? <StaffContent /> : null}
          {a === 'sellers' ? <StaffSellers /> : null}
          {a === 'discounts' ? <StaffDiscounts /> : null}
          {a === 'deliveries' ? <StaffDeliveries canReceive={perms.receiving} /> : null}
        </>
      ) : null}
    </OwnerScreen>
  );
}

function StaffReviews() {
  const [list, setList] = useState<{ id: string; rating: number; title: string; body: string; author: string; reply: string; product: string }[] | null>(null);
  const [edit, setEdit] = useState<{ id: string; reply: string } | null>(null);
  const reload = useCallback(() => {
    supabase
      .from('ec_reviews')
      .select('id, rating, title, body, author, reply, products (name)')
      .order('created_at', { ascending: false })
      .limit(100)
      .then(({ data }) =>
        setList(
          ((data ?? []) as Record<string, unknown>[]).map((r) => ({
            id: String(r.id),
            rating: Number(r.rating),
            title: String(r.title ?? ''),
            body: String(r.body ?? ''),
            author: String(r.author ?? ''),
            reply: String(r.reply ?? ''),
            product: String((r.products as { name?: string } | null)?.name ?? 'Store'),
          })),
        ),
      );
  }, []);
  useFocusEffect(reload);
  if (!list) return <ActivityIndicator color={C.accent} />;
  if (!list.length) return <EmptyState icon={EcIcons.chat} message="No reviews yet." />;
  return (
    <>
      {list.map((r) => (
        <Card key={r.id}>
          <Text style={[s.title, r.rating <= 2 && s.danger]}>
            {'★'.repeat(r.rating)}
            {'☆'.repeat(5 - r.rating)} · {r.product}
          </Text>
          {r.title ? <Text style={s.title}>{r.title}</Text> : null}
          <Text style={s.body}>{r.body}</Text>
          <Text style={s.small}>{r.author || 'Customer'}</Text>
          {edit?.id === r.id ? (
            <>
              <FormField label="Reply">
                <TextField value={edit.reply} onChangeText={(reply) => setEdit({ ...edit, reply })} multiline accessibilityLabel="Reply" />
              </FormField>
              <Button
                label="Save reply"
                onPress={async () => {
                  await staffReviewReply(r.id, edit.reply);
                  setEdit(null);
                  reload();
                }}
              />
            </>
          ) : (
            <>
              {r.reply ? <Text style={s.muted}>Reply: {r.reply}</Text> : null}
              <Button label={r.reply ? 'Change reply' : 'Reply'} variant="secondary" onPress={() => setEdit({ id: r.id, reply: r.reply })} />
            </>
          )}
        </Card>
      ))}
    </>
  );
}

function StaffContent() {
  const [list, setList] = useState<PlanItem[] | null>(null);
  useFocusEffect(
    useCallback(() => {
      planItems.load().then(setList);
    }, []),
  );
  const today = dayKey(new Date());
  if (!list) return <ActivityIndicator color={C.accent} />;
  const upcoming = list.filter((p) => (p.endsOn ?? p.startsOn) >= today && p.status !== 'cancelled');
  if (!upcoming.length) return <Text style={s.muted}>Nothing planned.</Text>;
  return (
    <>
      {upcoming.map((p) => (
        <Card key={p.id}>
          <Text style={s.title}>{p.title}</Text>
          <Text style={s.small}>
            {PLAN_KIND_LABEL[p.kind]} · {p.startsOn}
            {p.platform ? ` · ${p.platform}` : ''}
          </Text>
          {p.caption ? <Text style={s.body}>{p.caption}</Text> : null}
          {p.checklist.map((c, i) => (
            <Text key={`${i}${c.text}`} style={[s.body, c.done && styles.done]}>
              {c.done ? '✓' : '○'} {c.text}
            </Text>
          ))}
        </Card>
      ))}
    </>
  );
}

function StaffSellers() {
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState<{ name: string; units: number; orders: number }[] | null>(null);
  useEffect(() => {
    staffBestSellers(days).then(setRows);
  }, [days]);
  return (
    <>
      <Chips
        options={[
          { id: '7', label: '7 days' },
          { id: '30', label: '30 days' },
          { id: '90', label: '90 days' },
        ]}
        value={String(days)}
        onChange={(d) => setDays(Number(d))}
      />
      {!rows ? <ActivityIndicator color={C.accent} /> : null}
      <Card>
        {(rows ?? []).map((r, i) => (
          <InfoRow key={r.name} label={`${i + 1}. ${r.name}`} value={`${r.units} sold`} />
        ))}
        {rows && rows.length === 0 ? <Text style={s.muted}>No sales yet.</Text> : null}
      </Card>
    </>
  );
}

function StaffDiscounts() {
  const [list, setList] = useState<{ code: string; title: string; kind: string; value: number; endsAt: string | null; active: boolean }[] | null>(null);
  useEffect(() => {
    supabase
      .from('ec_discounts')
      .select('code, title, kind, value, ends_at, active')
      .order('created_at', { ascending: false })
      .limit(200)
      .then(({ data }) => setList(((data ?? []) as Record<string, unknown>[]).map((r) => ({ code: String(r.code), title: String(r.title ?? ''), kind: String(r.kind), value: Number(r.value), endsAt: (r.ends_at as string | null) ?? null, active: r.active !== false }))));
  }, []);
  if (!list) return <ActivityIndicator color={C.accent} />;
  return (
    <Card>
      {list.length === 0 ? <Text style={s.muted}>No discount codes.</Text> : null}
      {list.map((d) => (
        <InfoRow key={d.code} label={`${d.code}${d.endsAt ? ` · ends ${d.endsAt.slice(0, 10)}` : ''}`} value={d.kind === 'percent' ? `${d.value}% off` : d.kind === 'amount' ? `$${d.value} off` : 'Free shipping'} tone={d.active ? 'good' : undefined} />
      ))}
    </Card>
  );
}

function StaffDeliveries({ canReceive }: { canReceive: boolean }) {
  const [list, setList] = useState<{ id: string; number: string; status: string; expected: string | null; supplier: string; lines: number }[] | null>(null);
  useEffect(() => {
    supabase
      .from('ec_purchase_orders')
      .select('id, number, status, expected_date, suppliers (name), ec_po_lines (id)')
      .not('status', 'in', '(completed,cancelled,draft)')
      .order('expected_date')
      .limit(100)
      .then(({ data }) =>
        setList(
          ((data ?? []) as Record<string, unknown>[]).map((r) => ({
            id: String(r.id),
            number: String(r.number),
            status: String(r.status),
            expected: (r.expected_date as string | null) ?? null,
            supplier: String((r.suppliers as { name?: string } | null)?.name ?? 'Supplier'),
            lines: ((r.ec_po_lines ?? []) as unknown[]).length,
          })),
        ),
      );
  }, []);
  if (!list) return <ActivityIndicator color={C.accent} />;
  return (
    <>
      {list.length === 0 ? <Text style={s.muted}>No deliveries on the way.</Text> : null}
      {list.map((p) => (
        <Card key={p.id}>
          <View style={s.row}>
            <View style={s.flex}>
              <Text style={s.title}>
                {p.number} · {p.supplier}
              </Text>
              <Text style={s.small}>
                {p.lines} line{p.lines === 1 ? '' : 's'}
                {p.expected ? ` · due ${p.expected}` : ''}
              </Text>
            </View>
            <Badge label={p.status.replace(/_/g, ' ')} tone="info" />
          </View>
        </Card>
      ))}
      {canReceive ? <Text style={s.small}>To receive a delivery: count the items, then tell the owner (or use the scanner on the delivery in the owner’s Purchase orders when you have Products & stock access).</Text> : null}
    </>
  );
}

const styles = StyleSheet.create({
  clock: { minHeight: 48, borderRadius: Radius.medium, alignItems: 'center', justifyContent: 'center', marginTop: Spacing.one },
  clockText: { color: C.onAccent, fontSize: 16, fontWeight: '700' },
  done: { textDecorationLine: 'line-through', color: C.textSecondary },
});
