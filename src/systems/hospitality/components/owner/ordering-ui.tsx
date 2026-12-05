// NexGain Hospitality: pieces shared by the Suppliers, Ingredients and Orders
// screens. Big, simple controls (many owners aren't tech-savvy): unit buttons,
// a large − / + amount box, status labels, and the pop-ups to add or edit a
// supplier or an ingredient, and to add an ingredient to a menu item (search
// first, then "Create new").
import { useState, type ReactNode } from 'react';
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KeyboardAvoider, KeyboardAwareScrollView } from '@/components/keyboard/keyboard-aware';
import { FormField, TextField } from '@/components/owner/form';
import { Badge, Button, Card, EmptyState, Icon, OwnerScreen, PageHeader, goBack } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import {
  INVOICE_STATE_LABELS,
  ORDER_STATUS_LABELS,
  PRODUCT_UNITS,
  saveIngredient,
  saveProduct,
  saveSupplier,
  searchIngredients,
  setIngredientSuppliers,
  suppliersOf,
  UNITS,
  unassignedIngredients,
  useFoodSuppliers,
  useHasOrdering,
  useIngredients,
  useIngredientSuppliers,
  type FoodSupplier,
  type Ingredient,
  type IngredientDraft,
  type InvoiceState,
  type OrderStatus,
  type ProductDraft,
  type SupplierDraft,
  type SupplierProduct,
  type Unit,
} from '@/systems/hospitality/data/ordering';

export const OrderingIcons = {
  truck: { ios: 'shippingbox.fill', android: 'local_shipping', web: 'local_shipping' },
  supplier: { ios: 'building.2.fill', android: 'storefront', web: 'storefront' },
  ingredient: { ios: 'carrot.fill', android: 'egg', web: 'egg' },
  cart: { ios: 'cart.fill', android: 'shopping_cart', web: 'shopping_cart' },
  plus: { ios: 'plus', android: 'add', web: 'add' },
  minus: { ios: 'minus', android: 'remove', web: 'remove' },
  search: { ios: 'magnifyingglass', android: 'search', web: 'search' },
  edit: { ios: 'pencil', android: 'edit', web: 'edit' },
  close: { ios: 'xmark', android: 'close', web: 'close' },
  check: { ios: 'checkmark', android: 'check', web: 'check' },
  send: { ios: 'paperplane.fill', android: 'send', web: 'send' },
  repeat: { ios: 'arrow.clockwise', android: 'replay', web: 'replay' },
  pdf: { ios: 'doc.text.fill', android: 'picture_as_pdf', web: 'picture_as_pdf' },
} as const;

const STATUS_TONE: Record<OrderStatus, 'neutral' | 'info' | 'success' | 'warning'> = { draft: 'neutral', pending: 'warning', on_the_way: 'info', received: 'success' };

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return <Badge label={ORDER_STATUS_LABELS[status]} tone={STATUS_TONE[status]} />;
}

const INVOICE_TONE: Record<InvoiceState, 'neutral' | 'warning' | 'danger' | 'success'> = { none: 'neutral', unpaid: 'warning', overdue: 'danger', paid: 'success' };

/** No invoice / Unpaid / Overdue (red) / Paid. */
export function InvoiceBadge({ state }: { state: InvoiceState }) {
  return <Badge label={INVOICE_STATE_LABELS[state]} tone={INVOICE_TONE[state]} />;
}

/** Shown instead of a screen to businesses that aren't a restaurant or cafe. */
export function OrderingOnly({ title, children }: { title: string; children: ReactNode }) {
  const on = useHasOrdering();
  if (on) return <>{children}</>;
  return (
    <OwnerScreen>
      <PageHeader title={title} onBack={() => goBack('/hospitality/menu')} />
      <Card>
        <EmptyState icon={OrderingIcons.truck} message="Suppliers and ordering is for restaurants and cafes." />
      </Card>
    </OwnerScreen>
  );
}

/** The units, as big buttons. */
export function UnitChips({ value, onChange, units = UNITS }: { value: Unit; onChange: (unit: Unit) => void; units?: readonly Unit[] }) {
  return (
    <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Unit">
      {units.map((u) => {
        const on = u === value;
        return (
          <Pressable
            key={u}
            onPress={() => onChange(u)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.pressed]}>
            <Text style={[styles.chipText, on && styles.chipTextOn]}>{u}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A big − / + with the amount typed in between (decimals allowed, e.g. 2.5 kg). */
export function AmountStepper({ value, step, label, onChange }: { value: number; step: number; label: string; onChange: (n: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? String(Math.round(value * 1000) / 1000);
  return (
    <View style={styles.stepper}>
      <Pressable
        onPress={() => {
          setText(null);
          onChange(Math.max(0, Math.round((value - step) * 1000) / 1000));
        }}
        accessibilityRole="button"
        accessibilityLabel={`Less ${label}`}
        style={({ pressed }) => [styles.stepButton, pressed && styles.pressed]}>
        <Icon name={OrderingIcons.minus} color={C.text} size={22} />
      </Pressable>
      <TextInput
        value={shown}
        onChangeText={(t) => {
          const clean = t.replace(/[^\d.]/g, '').slice(0, 8);
          setText(clean);
          const n = Number(clean);
          if (clean !== '' && Number.isFinite(n)) onChange(n);
        }}
        onBlur={() => setText(null)}
        keyboardType="decimal-pad"
        selectTextOnFocus
        accessibilityLabel={`Amount of ${label}`}
        style={styles.stepInput}
      />
      <Pressable
        onPress={() => {
          setText(null);
          onChange(Math.round((value + step) * 1000) / 1000);
        }}
        accessibilityRole="button"
        accessibilityLabel={`More ${label}`}
        style={({ pressed }) => [styles.stepButton, pressed && styles.pressed]}>
        <Icon name={OrderingIcons.plus} color={C.text} size={22} />
      </Pressable>
    </View>
  );
}

/** A bottom pop-up that lifts above the keyboard. */
function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoider>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
          <KeyboardAwareScrollView contentContainerStyle={styles.sheetBody}>
            <Text style={styles.sheetTitle}>{title}</Text>
            {children}
          </KeyboardAwareScrollView>
        </View>
      </KeyboardAvoider>
    </Modal>
  );
}

export const EMPTY_SUPPLIER: SupplierDraft = { id: null, name: '', contactName: '', email: '', phone: '', notes: '' };

/** Add or edit a supplier. */
export function SupplierSheet({ initial, onClose, onSaved }: { initial: SupplierDraft | null; onClose: () => void; onSaved?: (s: FoodSupplier) => void }) {
  return (
    <Sheet visible={!!initial} title={initial?.id ? 'Edit supplier' : 'Add supplier'} onClose={onClose}>
      {initial && <SupplierForm key={initial.id ?? 'new'} initial={initial} onClose={onClose} onSaved={onSaved} />}
    </Sheet>
  );
}

function SupplierForm({ initial, onClose, onSaved }: { initial: SupplierDraft; onClose: () => void; onSaved?: (s: FoodSupplier) => void }) {
  const [d, setD] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (changes: Partial<SupplierDraft>) => setD((x) => ({ ...x, ...changes }));

  async function save() {
    setBusy(true);
    setError(null);
    const r = await saveSupplier(d);
    setBusy(false);
    if ('error' in r) return setError(r.error);
    Keyboard.dismiss();
    onSaved?.(r.supplier);
    onClose();
  }

  return (
    <>
      <FormField label="Business name">
        <TextField value={d.name} onChangeText={(name) => set({ name })} placeholder="e.g. Fresh Produce Co." maxLength={100} accessibilityLabel="Business name" />
      </FormField>
      <FormField label="Email (orders are sent here)">
        <TextField
          value={d.email}
          onChangeText={(email) => set({ email })}
          placeholder="orders@supplier.com"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={200}
          accessibilityLabel="Email"
        />
      </FormField>
      <FormField label="Contact person (optional)">
        <TextField value={d.contactName} onChangeText={(contactName) => set({ contactName })} placeholder="e.g. Sam" maxLength={100} accessibilityLabel="Contact person" />
      </FormField>
      <FormField label="Phone (optional)">
        <TextField value={d.phone} onChangeText={(phone) => set({ phone })} keyboardType="phone-pad" maxLength={40} accessibilityLabel="Phone" />
      </FormField>
      <FormField label="Notes (optional)">
        <TextField
          value={d.notes}
          onChangeText={(notes) => set({ notes })}
          placeholder="e.g. Delivers Tue & Fri, order by 2pm the day before"
          multiline
          maxLength={1000}
          accessibilityLabel="Notes"
        />
      </FormField>
      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      <Button label={busy ? 'Saving…' : 'Save supplier'} onPress={save} disabled={busy} />
      <Button label="Cancel" variant="secondary" onPress={onClose} />
    </>
  );
}


/** Add or edit an ingredient (or a supply like napkins): name, unit, usual supplier. */
export function IngredientSheet({ initial, onClose, onSaved }: { initial: IngredientDraft | null; onClose: () => void; onSaved?: (i: Ingredient) => void }) {
  return (
    <Sheet visible={!!initial} title={initial?.id ? 'Edit ingredient' : 'New ingredient'} onClose={onClose}>
      {initial && <IngredientForm key={initial.id ?? `new-${initial.name}`} initial={initial} onClose={onClose} onSaved={onSaved} />}
    </Sheet>
  );
}

function IngredientForm({ initial, onClose, onSaved }: { initial: IngredientDraft; onClose: () => void; onSaved?: (i: Ingredient) => void }) {
  const [d, setD] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    const r = await saveIngredient(d);
    setBusy(false);
    if ('error' in r) return setError(r.error);
    Keyboard.dismiss();
    onSaved?.(r.ingredient);
    onClose();
  }

  return (
    <>
      <FormField label="Name">
        <TextField value={d.name} onChangeText={(name) => setD((x) => ({ ...x, name }))} placeholder="e.g. Burger Bun" maxLength={100} accessibilityLabel="Ingredient name" />
      </FormField>
      <FormField label="You order it in">
        <UnitChips value={d.unit} onChange={(unit) => setD((x) => ({ ...x, unit }))} />
      </FormField>
      <FormField label="Supplier (tick every place you buy it from)">
        <SupplierChecklist value={d.supplierIds} onChange={(supplierIds) => setD((x) => ({ ...x, supplierIds }))} />
      </FormField>
      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      <Button label={busy ? 'Saving…' : 'Save ingredient'} onPress={save} disabled={busy} />
      <Button label="Cancel" variant="secondary" onPress={onClose} />
    </>
  );
}

/**
 * Which suppliers something is bought from: one big tick box per supplier
 * (shown here in the form, not in a pop-up). Ticking one adds the ingredient
 * to that supplier's "Products they sell".
 */
export function SupplierChecklist({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const suppliers = useFoodSuppliers();
  if (suppliers.length === 0) return <Text style={styles.muted}>No suppliers yet. Add them in More › Suppliers, then tick them here.</Text>;
  return (
    <View style={styles.checklist}>
      {suppliers.map((s) => {
        const on = value.includes(s.id);
        return (
          <Pressable
            key={s.id}
            onPress={() => onChange(on ? value.filter((id) => id !== s.id) : [...value, s.id])}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            accessibilityLabel={s.name}
            style={({ pressed }) => [styles.checkRow, on && styles.checkRowOn, pressed && styles.pressed]}>
            <View style={[styles.checkBox, on && styles.checkBoxOn]}>{on && <Icon name={OrderingIcons.check} color={C.onAccent} size={18} />}</View>
            <Text style={styles.checkText}>{s.name}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** "Assign supplier" for an ingredient with none: just the tick list and Save. */
export function AssignSupplierSheet({ ingredient, onClose }: { ingredient: Ingredient | null; onClose: () => void }) {
  return (
    <Sheet visible={!!ingredient} title={ingredient ? `Who sells ${ingredient.name}?` : ''} onClose={onClose}>
      {ingredient && <AssignForm key={ingredient.id} ingredient={ingredient} onClose={onClose} />}
    </Sheet>
  );
}

function AssignForm({ ingredient, onClose }: { ingredient: Ingredient; onClose: () => void }) {
  const links = useIngredientSuppliers();
  const [ids, setIds] = useState(() => suppliersOf(ingredient.id, links));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    if (ids.length === 0) return setError('Tick at least one supplier.');
    setBusy(true);
    setError(null);
    const problem = await setIngredientSuppliers(ingredient.id, ids);
    setBusy(false);
    if (problem) return setError(problem);
    onClose();
  }
  return (
    <>
      <Text style={styles.muted}>Tick every supplier you buy it from. It’s added to their products, ready to order.</Text>
      <SupplierChecklist value={ids} onChange={setIds} />
      {error && <Text style={styles.error}>{error}</Text>}
      <Button label={busy ? 'Saving…' : 'Save'} onPress={save} disabled={busy} />
      <Button label="Cancel" variant="secondary" onPress={onClose} />
    </>
  );
}

/** Ingredients with no supplier yet, each with an "Assign supplier" button. Nothing shows when there are none. */
export function UnassignedIngredientsCard() {
  const ingredients = useIngredients();
  const links = useIngredientSuppliers();
  const [assigning, setAssigning] = useState<Ingredient | null>(null);
  const unassigned = unassignedIngredients(ingredients, links);
  if (unassigned.length === 0) return null;
  return (
    <Card title={`Unassigned ingredients (${unassigned.length})`} icon={OrderingIcons.ingredient}>
      <Text style={styles.muted}>These have no supplier yet, so they can’t be ordered. Tap Assign supplier.</Text>
      {unassigned.map((i, n) => (
        <View key={i.id} style={[styles.assignRow, n > 0 && styles.divider]}>
          <Text style={[styles.pickName, styles.flex]}>{i.name}</Text>
          <Pressable onPress={() => setAssigning(i)} accessibilityRole="button" accessibilityLabel={`Assign supplier for ${i.name}`} style={({ pressed }) => [styles.assignButton, pressed && styles.pressed]}>
            <Text style={styles.assignText}>Assign supplier</Text>
          </Pressable>
        </View>
      ))}
      <AssignSupplierSheet ingredient={assigning} onClose={() => setAssigning(null)} />
    </Card>
  );
}

/** Add or edit one of a supplier's products: name, unit, pack size and price (both optional). */
export function ProductSheet({ initial, onClose, onSaved }: { initial: ProductDraft | null; onClose: () => void; onSaved?: (p: SupplierProduct) => void }) {
  return (
    <Sheet visible={!!initial} title={initial?.id ? 'Edit product' : 'Add product'} onClose={onClose}>
      {initial && <ProductForm key={initial.id ?? 'new'} initial={initial} onClose={onClose} onSaved={onSaved} />}
    </Sheet>
  );
}

/** The product form on its own (also used inside New Order's "+ Add item", with no pop-up). */
export function ProductForm({ initial, onClose, onSaved }: { initial: ProductDraft; onClose: () => void; onSaved?: (p: SupplierProduct) => void }) {
  const [d, setD] = useState(initial);
  const [priceText, setPriceText] = useState(initial.price === null ? '' : initial.price.toFixed(2));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const units = PRODUCT_UNITS.includes(d.unit) ? PRODUCT_UNITS : [...PRODUCT_UNITS, d.unit];

  async function save() {
    const t = priceText.replace(/[$,\s]/g, '');
    const price = t === '' ? null : Number(t);
    if (price !== null && !Number.isFinite(price)) return setError('Enter the price as a number, e.g. 12.50 (or leave it empty).');
    setBusy(true);
    setError(null);
    const r = await saveProduct({ ...d, price });
    setBusy(false);
    if ('error' in r) return setError(r.error);
    Keyboard.dismiss();
    onSaved?.(r.product);
    onClose();
  }

  return (
    <>
      <FormField label="Product name">
        <TextField value={d.name} onChangeText={(name) => setD((x) => ({ ...x, name }))} placeholder="e.g. Burger Buns" maxLength={100} accessibilityLabel="Product name" />
      </FormField>
      <FormField label="Sold in">
        <UnitChips value={d.unit} units={units} onChange={(unit) => setD((x) => ({ ...x, unit }))} />
      </FormField>
      <FormField label="Pack size (optional)">
        <TextField value={d.packSize} onChangeText={(packSize) => setD((x) => ({ ...x, packSize }))} placeholder="e.g. pack of 12" maxLength={40} accessibilityLabel="Pack size" />
      </FormField>
      <FormField label="Price ($, optional)">
        <TextField value={priceText} onChangeText={setPriceText} placeholder="e.g. 12.50" keyboardType="decimal-pad" accessibilityLabel="Price" />
      </FormField>
      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      <Button label={busy ? 'Saving…' : 'Save product'} onPress={save} disabled={busy} />
      <Button label="Cancel" variant="secondary" onPress={onClose} />
    </>
  );
}

/**
 * "Add Ingredient" on a menu item: search the ingredients already saved (so
 * Burger Bun is only saved once), or "Create new" when it isn't there.
 */
export function IngredientPicker({
  visible,
  exclude,
  onPick,
  onClose,
}: {
  visible: boolean;
  /** Already on this menu item. */
  exclude: string[];
  onPick: (ingredient: Ingredient) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const ingredients = useIngredients();
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState<IngredientDraft | null>(null);
  const shown = searchIngredients(
    ingredients.filter((i) => !exclude.includes(i.id)),
    query,
  );
  const typed = query.trim();
  const exact = typed && ingredients.some((i) => i.name.trim().toLowerCase() === typed.toLowerCase());

  const close = () => {
    Keyboard.dismiss();
    setQuery('');
    setCreating(null);
    onClose();
  };

  /** Added (picked or just created): back to the screen it was opened from, to add more. */
  const finish = (ingredient: Ingredient) => {
    onPick(ingredient);
    close();
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={creating ? () => setCreating(null) : close}>
      <KeyboardAvoider>
        <View style={[styles.screen, { paddingTop: insets.top }]}>
          <View style={styles.header}>
            {creating ? (
              <Pressable onPress={() => setCreating(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back to the list" style={styles.headerButton}>
                <Icon name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }} color={C.accent} size={20} />
              </Pressable>
            ) : (
              <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" style={styles.headerButton}>
                <Icon name={OrderingIcons.close} color={C.accent} size={20} />
              </Pressable>
            )}
            <Text style={styles.headerTitle}>{creating ? 'New ingredient' : 'Add ingredient'}</Text>
          </View>
          {creating ? (
            // Created here, in the same screen (a second pop-up on top of this one turned the screen black when both closed).
            <KeyboardAwareScrollView contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + Spacing.four }]}>
              <IngredientForm key={`new-${creating.name}`} initial={creating} onClose={() => setCreating(null)} onSaved={finish} />
            </KeyboardAwareScrollView>
          ) : (
            <>
          <View style={styles.searchBox}>
            <Icon name={OrderingIcons.search} color={C.textSecondary} size={18} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search your ingredients"
              placeholderTextColor={C.textMuted}
              autoFocus
              autoCorrect={false}
              accessibilityLabel="Search your ingredients"
              style={styles.searchInput}
            />
          </View>
          <ScrollView contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + Spacing.four }]} keyboardShouldPersistTaps="handled">
            {typed && !exact ? (
              <Pressable
                onPress={() => setCreating({ id: null, name: typed, unit: 'each', supplierIds: [] })}
                accessibilityRole="button"
                style={({ pressed }) => [styles.createRow, pressed && styles.pressed]}>
                <Icon name={OrderingIcons.plus} color={C.accent} size={20} />
                <Text style={styles.createText}>Create new “{typed}”</Text>
              </Pressable>
            ) : !typed ? (
              <Button label="Create a new ingredient" icon={OrderingIcons.plus} variant="secondary" onPress={() => setCreating({ id: null, name: '', unit: 'each', supplierIds: [] })} />
            ) : null}
            {shown.map((i) => (
              <Pressable
                key={i.id}
                onPress={() => finish(i)}
                accessibilityRole="button"
                accessibilityLabel={`Add ${i.name}`}
                style={({ pressed }) => [styles.pickRow, pressed && styles.pressed]}>
                <Text style={styles.pickName}>{i.name}</Text>
                <Text style={styles.muted}>{i.unit}</Text>
              </Pressable>
            ))}
            {shown.length === 0 && !typed && <Text style={[styles.muted, styles.center]}>No ingredients saved yet. Type one above to create it.</Text>}
          </ScrollView>
            </>
          )}
        </View>
      </KeyboardAvoider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  center: { textAlign: 'center' },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  error: { color: C.danger, fontSize: 14, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { minHeight: 44, minWidth: 56, paddingHorizontal: Spacing.three, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { color: C.text, fontSize: 16, fontWeight: '600' },
  chipTextOn: { color: C.onAccent },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  stepButton: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accentSoft },
  stepInput: {
    minWidth: 76,
    height: 52,
    paddingHorizontal: Spacing.two,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.inputBorder,
    backgroundColor: C.surface,
    color: C.text,
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
  },
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: { maxHeight: '90%', borderTopLeftRadius: Radius.large, borderTopRightRadius: Radius.large, backgroundColor: C.background },
  sheetBody: { padding: Spacing.three, gap: Spacing.three - 4 },
  sheetTitle: { color: C.text, fontSize: 20, fontWeight: '700' },
  select: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: Spacing.three, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.inputBorder, backgroundColor: C.surface },
  selectText: { color: C.text, fontSize: 16 },
  screen: { flex: 1, backgroundColor: C.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two },
  headerButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { color: C.text, fontSize: 20, fontWeight: '700' },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    marginHorizontal: Spacing.three,
    paddingHorizontal: Spacing.three,
    minHeight: 52,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  searchInput: { flex: 1, color: C.text, fontSize: 17 },
  list: { padding: Spacing.three, gap: Spacing.two },
  createRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 56, paddingHorizontal: Spacing.three, borderRadius: Radius.medium, backgroundColor: C.accentSoft },
  createText: { color: C.accent, fontSize: 17, fontWeight: '700', flex: 1 },
  pickRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 56, paddingHorizontal: Spacing.three, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  pickName: { color: C.text, fontSize: 17, fontWeight: '600', flex: 1 },
  flex: { flex: 1 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  checklist: { gap: Spacing.two },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, minHeight: 56, paddingHorizontal: Spacing.three, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  checkRowOn: { borderColor: C.accent, backgroundColor: C.accentSoft },
  checkBox: { width: 30, height: 30, borderRadius: 8, borderWidth: 2, borderColor: C.inputBorder, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface },
  checkBoxOn: { backgroundColor: C.accent, borderColor: C.accent },
  checkText: { color: C.text, fontSize: 17, fontWeight: '600', flex: 1 },
  assignRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two, minHeight: 56 },
  assignButton: { minHeight: 44, paddingHorizontal: Spacing.three, borderRadius: Radius.medium, justifyContent: 'center', backgroundColor: C.accent },
  assignText: { color: C.onAccent, fontSize: 15, fontWeight: '700' },
});
