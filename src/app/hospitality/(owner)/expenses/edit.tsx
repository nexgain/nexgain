import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { DateField, FormField, TextField } from '@/components/owner/form';
import { Button, Card, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { deleteExpense, receiptLink, saveExpense, useExpenses, WAGES_CATEGORY, type ExpensePaymentMethod } from '@/data/finance';
import { businessUsesGst } from '@/data/super-rules';
import { useFoodSuppliers } from '@/systems/hospitality/data/ordering';
import {
  addCustomCategory,
  categoryName,
  EXPENSE_CATEGORIES,
  gstOf,
  PAYMENT_METHODS,
  useCustomCategories,
} from '@/systems/hospitality/data/profit';

type PickedFile = { uri: string; name: string; mimeType: string };

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromKey = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const money = (t: string) => {
  const clean = t.replace(/[$,\s]/g, '');
  return clean === '' ? null : Number(clean);
};

// Add / change an expense (NexGain Hospitality): date, amount, who was paid,
// category (or the owner's own), how it was paid (business card, bank
// transfer, cash, paid invoice), the GST (only for businesses that charge
// GST: it feeds the GST page), a note and a receipt photo. Saved as "manual".
export default function HospitalityExpenseEditScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const existing = useExpenses().find((e) => e.id === id) ?? null;
  const business = useBusiness();
  const usesGst = businessUsesGst(business);
  const suppliers = useFoodSuppliers();
  const custom = useCustomCategories();

  const [amountText, setAmountText] = useState(existing ? existing.amount.toFixed(2) : '');
  const [date, setDate] = useState(existing?.date ?? dayKey(new Date()));
  const [payee, setPayee] = useState(existing?.payee || existing?.description || '');
  const [supplierId, setSupplierId] = useState<string | null>(existing?.supplierId ?? null);
  const [category, setCategory] = useState<string | null>(existing ? categoryName(existing.category) : null);
  const [method, setMethod] = useState<ExpensePaymentMethod | null>(existing?.paymentMethod ?? null);
  const [gstText, setGstText] = useState(existing?.gst !== null && existing?.gst !== undefined ? existing.gst.toFixed(2) : '');
  const [gstTouched, setGstTouched] = useState(existing?.gst !== null && existing?.gst !== undefined);
  const [note, setNote] = useState(existing && existing.payee ? existing.description : '');
  const [receipt, setReceipt] = useState<PickedFile | null>(null);
  const [removeReceipt, setRemoveReceipt] = useState(false);
  const [newCategory, setNewCategory] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const amount = money(amountText);
  // GST: 1/11 of the amount unless the owner typed their own.
  const gst = !usesGst ? null : gstTouched ? money(gstText) : amount !== null && Number.isFinite(amount) ? gstOf(amount) : null;
  const categories = [...EXPENSE_CATEGORIES.filter((c) => c !== WAGES_CATEGORY), ...custom];
  const hasReceipt = !!receipt || (!!existing?.receiptPath && !removeReceipt);

  async function photo(camera: boolean) {
    setError(null);
    if (camera) {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) return setError('NexGain needs camera access to take a photo. You can allow it in your phone’s Settings.');
    }
    const result = camera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.6 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.6 });
    if (result.canceled) return;
    const a = result.assets[0];
    setReceipt({ uri: a.uri, name: a.fileName ?? 'receipt.jpg', mimeType: a.mimeType ?? 'image/jpeg' });
  }

  async function pdf() {
    setError(null);
    const result = await DocumentPicker.getDocumentAsync({ type: ['image/*', 'application/pdf'], copyToCacheDirectory: true });
    if (result.canceled) return;
    const a = result.assets[0];
    setReceipt({ uri: a.uri, name: a.name || 'receipt.pdf', mimeType: a.mimeType ?? 'application/pdf' });
  }

  async function addCategory() {
    const problem = await addCustomCategory(newCategory ?? '');
    if (problem) return setError(problem);
    setCategory((newCategory ?? '').trim().replace(/\s+/g, ' '));
    setNewCategory(null);
  }

  async function save() {
    setError(null);
    if (amount === null || !Number.isFinite(amount) || amount <= 0) return setError('Enter the amount, e.g. 230.00.');
    if (!payee.trim()) return setError('Type who was paid, e.g. Bidfood.');
    if (!category) return setError('Choose a category.');
    if (usesGst && gst !== null && (!Number.isFinite(gst) || gst < 0 || gst > amount)) return setError('The GST must be a number no bigger than the amount.');
    setBusy(true);
    try {
      await saveExpense(
        {
          date,
          amount: Math.round(amount * 100) / 100,
          category,
          // The description shows on Transactions and the GST page: who was paid, and the note.
          description: [payee.trim(), note.trim()].filter(Boolean).join(' – ').slice(0, 300),
          payee: payee.trim(),
          supplierId,
          paymentMethod: method,
          gst: usesGst ? gst : null,
          source: existing?.source ?? 'manual',
          receipt,
          removeReceipt,
        },
        existing ?? undefined,
      );
      goBack('/hospitality/expenses' as Href);
    } catch {
      setError('Couldn’t save the expense. Please try again.');
      setBusy(false);
    }
  }

  return (
    <OwnerScreen>
      <PageHeader title={existing ? 'Change expense' : 'Add Expense'} onBack={() => goBack('/hospitality/expenses' as Href)} />

      <Card>
        <FormField label="Amount ($)">
          <TextField value={amountText} onChangeText={setAmountText} placeholder="e.g. 230.00" keyboardType="decimal-pad" accessibilityLabel="Amount" />
        </FormField>
        <FormField label="Date">
          <DateField label="Date" value={fromKey(date)} onChange={(d) => setDate(dayKey(d))} />
        </FormField>
        <FormField label="Who was paid">
          <TextField
            value={payee}
            onChangeText={(t) => {
              setPayee(t);
              setSupplierId(suppliers.find((s) => s.name.toLowerCase() === t.trim().toLowerCase())?.id ?? null);
            }}
            placeholder="e.g. Bidfood"
            maxLength={120}
            accessibilityLabel="Who was paid"
          />
        </FormField>
        {suppliers.length > 0 && (
          <View style={styles.chips}>
            {suppliers.slice(0, 8).map((s) => (
              <Chip
                key={s.id}
                label={s.name}
                on={supplierId === s.id}
                onPress={() => {
                  setPayee(s.name);
                  setSupplierId(s.id);
                  if (!category) setCategory('Ingredients/Food');
                }}
              />
            ))}
          </View>
        )}
      </Card>

      <Card title="Category">
        <View style={styles.chips}>
          {categories.map((c) => (
            <Chip key={c} label={c} on={category === c} onPress={() => setCategory(c)} />
          ))}
          {newCategory === null && <Chip label="+ Add a category" on={false} onPress={() => setNewCategory('')} />}
        </View>
        {newCategory !== null && (
          <View style={styles.inline}>
            <View style={styles.flex}>
              <TextField value={newCategory} onChangeText={setNewCategory} placeholder="e.g. Coffee beans" maxLength={40} autoFocus accessibilityLabel="New category" />
            </View>
            <Button label="Add" onPress={addCategory} />
          </View>
        )}
      </Card>

      <Card title="How it was paid">
        <View style={styles.chips}>
          {PAYMENT_METHODS.map((m) => (
            <Chip key={m.id} label={m.label} on={method === m.id} onPress={() => setMethod(method === m.id ? null : m.id)} />
          ))}
        </View>
      </Card>

      {usesGst && (
        <Card title="GST">
          <FormField label="GST included ($)">
            <TextField
              value={gstTouched ? gstText : gst === null ? '' : gst.toFixed(2)}
              onChangeText={(t) => {
                setGstTouched(true);
                setGstText(t);
              }}
              placeholder="0.00"
              keyboardType="decimal-pad"
              accessibilityLabel="GST included"
            />
          </FormField>
          <Text style={styles.muted}>Worked out as 1/11 of the amount. Change it if your receipt shows a different GST (0 if there’s no GST). It goes on your GST page.</Text>
        </Card>
      )}

      <Card>
        <FormField label="Note (optional)">
          <TextField value={note} onChangeText={setNote} placeholder="e.g. Weekly veg order" multiline maxLength={200} accessibilityLabel="Note" />
        </FormField>
        <FormField label="Receipt photo (optional)">
          {hasReceipt ? (
            <View style={styles.receipt}>
              <Icon name={OwnerIcons.receipt} color={C.accent} size={18} />
              <Pressable
                onPress={async () => {
                  if (receipt || !existing?.receiptPath) return;
                  try {
                    await Linking.openURL(await receiptLink(existing.receiptPath));
                  } catch {
                    setError('Couldn’t open the receipt. Please try again.');
                  }
                }}
                accessibilityRole="button"
                style={styles.flex}>
                <Text style={styles.receiptName} numberOfLines={1}>
                  {receipt ? receipt.name : 'View receipt'}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setReceipt(null);
                  setRemoveReceipt(true);
                }}
                accessibilityRole="button"
                accessibilityLabel="Remove receipt"
                hitSlop={8}>
                <Text style={styles.remove}>Remove</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.receiptButtons}>
              <Button label="Take a photo" variant="secondary" onPress={() => photo(true)} />
              <Button label="Choose a photo" variant="secondary" onPress={() => photo(false)} />
              <Button label="Choose a PDF" variant="secondary" onPress={pdf} />
            </View>
          )}
        </FormField>
      </Card>

      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      <Button label={busy ? 'Saving…' : 'Save expense'} onPress={save} disabled={busy} />
      {existing && <Button label="Delete expense" variant="secondary" onPress={() => setConfirmDelete(true)} disabled={busy} />}

      <ConfirmDialog
        visible={confirmDelete}
        message="Delete this expense? It’s taken out of your spending and profit."
        confirmLabel="Delete"
        onConfirm={async () => {
          setConfirmDelete(false);
          if (!existing) return;
          try {
            await deleteExpense(existing);
            goBack('/hospitality/expenses' as Href);
          } catch {
            setError('Couldn’t delete it. Please try again.');
          }
        }}
        onCancel={() => setConfirmDelete(false)}
      />
    </OwnerScreen>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.pressed]}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  error: { color: C.danger, fontSize: 15, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { minHeight: 46, paddingHorizontal: Spacing.three, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, justifyContent: 'center' },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { color: C.text, fontSize: 16, fontWeight: '600' },
  chipTextOn: { color: C.onAccent },
  inline: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  receipt: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 48 },
  receiptName: { color: C.accent, fontSize: 16, fontWeight: '600' },
  remove: { color: C.danger, fontSize: 15, fontWeight: '600' },
  receiptButtons: { gap: Spacing.two },
});
