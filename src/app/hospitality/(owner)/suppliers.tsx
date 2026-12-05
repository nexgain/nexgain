import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Card, EmptyState, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { router } from '@/lib/nav';
import { EMPTY_SUPPLIER, OrderingIcons, OrderingOnly, SupplierSheet, UnassignedIngredientsCard } from '@/systems/hospitality/components/owner/ordering-ui';
import { useFoodSuppliers, useOrderingLoaded, useSupplierProducts, type SupplierDraft } from '@/systems/hospitality/data/ordering';

// Suppliers (restaurants and cafes): who the business orders food and supplies
// from. Add Supplier, then tap one to see the products they sell and past
// orders, and to order from it. Ingredients with no supplier are listed too.
export default function SuppliersScreen() {
  return (
    <OrderingOnly title="Suppliers">
      <Suppliers />
    </OrderingOnly>
  );
}

function Suppliers() {
  const loaded = useOrderingLoaded();
  const suppliers = useFoodSuppliers();
  const products = useSupplierProducts();
  const [adding, setAdding] = useState<SupplierDraft | null>(null);

  return (
    <OwnerScreen>
      <PageHeader title="Suppliers" subtitle="Who you order food and supplies from." onBack={() => goBack('/hospitality/menu')} />
      <Button label="Add Supplier" icon={OrderingIcons.plus} onPress={() => setAdding({ ...EMPTY_SUPPLIER })} />

      {!loaded ? (
        <ActivityIndicator color={C.accent} style={styles.loading} />
      ) : suppliers.length === 0 ? (
        <Card>
          <EmptyState icon={OrderingIcons.supplier} message="No suppliers yet. Tap Add Supplier: their business name and the email you send orders to." />
        </Card>
      ) : (
        <Card>
          {suppliers.map((s, i) => {
            const count = products.filter((p) => p.supplierId === s.id).length;
            return (
              <Pressable
                key={s.id}
                onPress={() => router.push({ pathname: '/hospitality/supplier/[id]', params: { id: s.id } })}
                accessibilityRole="button"
                accessibilityLabel={`${s.name}, ${s.email}`}
                style={({ pressed }) => [styles.row, i > 0 && styles.divider, pressed && styles.pressed]}>
                <View style={styles.flex}>
                  <Text style={styles.name}>{s.name}</Text>
                  <Text style={styles.muted} numberOfLines={1}>
                    {[s.contactName, s.email].filter(Boolean).join(' · ')}
                  </Text>
                  <Text style={styles.muted}>
                    {count} product{count === 1 ? '' : 's'}
                  </Text>
                </View>
                <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={14} />
              </Pressable>
            );
          })}
        </Card>
      )}

      <UnassignedIngredientsCard />
      <SupplierSheet initial={adding} onClose={() => setAdding(null)} />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  pressed: { opacity: 0.7 },
  loading: { marginTop: Spacing.five },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three - 2, minHeight: 64 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  name: { color: C.text, fontSize: 17, fontWeight: '700' },
  muted: { color: C.textSecondary, fontSize: 14 },
});
