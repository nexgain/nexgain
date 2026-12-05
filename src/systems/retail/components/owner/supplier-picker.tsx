// NexGain Retail: choose who an order goes to. A full-screen, searchable list
// of every supplier added in Suppliers, each showing its business name,
// contact person, email, phone, website, address and notes (whichever are
// filled in). With no suppliers yet: a short message and an Add supplier button.
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KeyboardAvoider, KeyboardAwareScrollView } from '@/components/keyboard/keyboard-aware';
import { IconSquare, Pill } from '@/systems/retail/components/owner/retail-ui';
import { StockIcons } from '@/systems/retail/components/owner/stock-ui';
import { Button, Icon } from '@/systems/retail/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { isConnected, type Supplier } from '@/systems/retail/data/stock';

/** Suppliers matching every word typed (name, contact, email, phone, website, address or notes). */
export function searchSuppliers(suppliers: Supplier[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return suppliers;
  return suppliers.filter((s) => {
    const text = [s.name, s.contactName, s.email, s.phone, s.website, s.address, s.notes].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export function SupplierPicker({
  visible,
  suppliers,
  selectedId,
  onPick,
  onAddSupplier,
  onClose,
}: {
  visible: boolean;
  suppliers: Supplier[];
  selectedId: string | null;
  onPick: (supplier: Supplier) => void;
  /** Opens the Add Supplier form (and comes back to the order afterwards). */
  onAddSupplier: () => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const shown = searchSuppliers(suppliers, query);

  const close = () => {
    setQuery('');
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={close}>
      <KeyboardAvoider>
        <View style={[styles.screen, { paddingTop: insets.top }]}>
          <View style={styles.header}>
            <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" style={styles.headerButton}>
              <Icon name={StockIcons.close} color={C.accent} size={18} />
            </Pressable>
            <Text style={styles.headerTitle}>Choose supplier</Text>
          </View>

          {suppliers.length === 0 ? (
            <View style={styles.empty}>
              <IconSquare icon={StockIcons.factory} size={56} />
              <Text style={styles.emptyTitle}>No suppliers yet</Text>
              <Text style={styles.muted}>Add the business you buy stock from. Their email is where your orders are sent.</Text>
              <Button
                label="Add supplier"
                icon={StockIcons.plus}
                onPress={() => {
                  close();
                  onAddSupplier();
                }}
              />
            </View>
          ) : (
            <>
              <View style={styles.searchBox}>
                <Icon name={StockIcons.search} color={C.textSecondary} size={16} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search suppliers"
                  placeholderTextColor={C.textMuted}
                  autoCorrect={false}
                  accessibilityLabel="Search suppliers"
                  style={styles.searchInput}
                />
              </View>
              <KeyboardAwareScrollView contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + Spacing.four }]} keyboardShouldPersistTaps="handled">
                {shown.map((s) => {
                  const on = s.id === selectedId;
                  const site = s.website.replace(/^https?:\/\//, '');
                  return (
                    <Pressable
                      key={s.id}
                      onPress={() => {
                        onPick(s);
                        close();
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`${s.name}${s.email ? `, ${s.email}` : ', no email'}`}
                      style={({ pressed }) => [styles.card, on && styles.cardOn, pressed && styles.pressed]}>
                      <View style={styles.cardHead}>
                        <Text style={styles.name}>{s.name}</Text>
                        {on ? (
                          <Icon name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }} color={C.accent} size={20} />
                        ) : !isConnected(s) ? (
                          <Pill label="No email" tone="warning" />
                        ) : null}
                      </View>
                      {s.contactName ? <Detail label="Contact" value={s.contactName} /> : null}
                      {s.email ? <Detail label="Email" value={s.email} /> : null}
                      {s.phone ? <Detail label="Phone" value={s.phone} /> : null}
                      {site ? <Detail label="Website" value={site} /> : null}
                      {s.address ? <Detail label="Address" value={s.address} /> : null}
                      {s.notes ? <Detail label="Notes" value={s.notes} /> : null}
                    </Pressable>
                  );
                })}
                {shown.length === 0 && <Text style={[styles.muted, styles.center]}>No suppliers match “{query.trim()}”.</Text>}
                <Button
                  label="Add a new supplier"
                  variant="secondary"
                  icon={StockIcons.plus}
                  onPress={() => {
                    close();
                    onAddSupplier();
                  }}
                />
              </KeyboardAwareScrollView>
            </>
          )}
        </View>
      </KeyboardAvoider>
    </Modal>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <Text style={styles.detail} numberOfLines={3}>
      <Text style={styles.detailLabel}>{label}: </Text>
      {value}
    </Text>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.background },
  pressed: { opacity: 0.7 },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two },
  headerButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { color: C.text, fontSize: 18, fontWeight: '700' },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    marginHorizontal: Spacing.three,
    paddingHorizontal: Spacing.three - 4,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  searchInput: { flex: 1, minHeight: 46, color: C.text, fontSize: 15 },
  list: { padding: Spacing.three, gap: Spacing.two },
  card: { gap: 3, padding: Spacing.three - 2, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  cardOn: { borderColor: C.accent, borderWidth: 2, backgroundColor: C.accentSoft },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two, marginBottom: 2 },
  name: { flex: 1, color: C.text, fontSize: 16, fontWeight: '700' },
  detail: { color: C.text, fontSize: 14 },
  detailLabel: { color: C.textSecondary, fontWeight: '600' },
  muted: { color: C.textSecondary, fontSize: 14, textAlign: 'center', lineHeight: 20 },
  center: { textAlign: 'center', paddingVertical: Spacing.three },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.three - 4, padding: Spacing.four },
  emptyTitle: { color: C.text, fontSize: 18, fontWeight: '700' },
});
