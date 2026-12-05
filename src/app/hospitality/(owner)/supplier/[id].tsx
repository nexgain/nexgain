import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { Button, Card, EmptyState, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { formatShortDate } from '@/data/employee-roster';
import { router } from '@/lib/nav';
import { formatMoney } from '@/data/payroll';
import { OrderingIcons, OrderingOnly, OrderStatusBadge, ProductSheet, SupplierSheet } from '@/systems/hospitality/components/owner/ordering-ui';
import {
  deleteProduct,
  deleteSupplier,
  itemsText,
  productsOf,
  useFoodOrders,
  useFoodSuppliers,
  useSupplierProducts,
  type ProductDraft,
  type SupplierDraft,
  type SupplierProduct,
} from '@/systems/hospitality/data/ordering';

// One supplier (restaurants and cafes): their details (Edit, Delete), the
// "Products they sell" (add, edit, delete: name, unit, pack size, price),
// their past orders, and New Order.
export default function SupplierScreen() {
  return (
    <OrderingOnly title="Supplier">
      <Supplier />
    </OrderingOnly>
  );
}

function Supplier() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const supplier = useFoodSuppliers().find((s) => s.id === id) ?? null;
  const products = productsOf(id, useSupplierProducts());
  const [productDraft, setProductDraft] = useState<ProductDraft | null>(null);
  const [deletingProduct, setDeletingProduct] = useState<SupplierProduct | null>(null);
  const orders = useFoodOrders().filter((o) => o.supplierId === id);
  const [editing, setEditing] = useState<SupplierDraft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!supplier) {
    return (
      <OwnerScreen>
        <PageHeader title="Supplier" onBack={() => goBack('/hospitality/suppliers')} />
        <Card>
          <EmptyState icon={OrderingIcons.supplier} message="This supplier can’t be found." />
        </Card>
      </OwnerScreen>
    );
  }

  return (
    <OwnerScreen>
      <PageHeader title={supplier.name} onBack={() => goBack('/hospitality/suppliers')} />

      <Button
        label="New Order"
        icon={OrderingIcons.cart}
        onPress={() => router.push({ pathname: '/hospitality/order/[id]', params: { id: 'new', supplier: supplier.id } })}
      />

      <Card
        title="Details"
        icon={OrderingIcons.supplier}
        right={
          <Pressable onPress={() => setEditing({ ...supplier })} accessibilityRole="button" accessibilityLabel={`Edit ${supplier.name}`} hitSlop={10} style={({ pressed }) => [styles.edit, pressed && styles.pressed]}>
            <Text style={styles.editText}>Edit</Text>
          </Pressable>
        }>
        <Line label="Email" value={supplier.email} onPress={() => Linking.openURL(`mailto:${supplier.email}`)} />
        {supplier.contactName ? <Line label="Contact" value={supplier.contactName} /> : null}
        {supplier.phone ? <Line label="Phone" value={supplier.phone} onPress={() => Linking.openURL(`tel:${supplier.phone.replace(/[^0-9+]/g, '')}`)} /> : null}
        {supplier.notes ? <Line label="Notes" value={supplier.notes} /> : null}
      </Card>

      <Card title={`Products they sell (${products.length})`} icon={OrderingIcons.ingredient}>
        {products.length === 0 ? (
          <Text style={styles.muted}>
            Nothing yet. Tap Add product, or give an ingredient this supplier (on a menu item or in Ingredients) and it’s added here.
          </Text>
        ) : (
          products.map((p, n) => (
            <View key={p.id} style={[styles.productRow, n > 0 && styles.divider]}>
              <Pressable
                onPress={() => setProductDraft({ ...p })}
                accessibilityRole="button"
                accessibilityLabel={`Edit ${p.name}`}
                style={({ pressed }) => [styles.flex, pressed && styles.pressed]}>
                <Text style={styles.value}>{p.name}</Text>
                <Text style={styles.muted}>{[p.packSize.trim(), `sold in ${p.unit}`, p.price !== null ? formatMoney(p.price) : ''].filter(Boolean).join(' · ')}</Text>
              </Pressable>
              <Pressable onPress={() => setDeletingProduct(p)} accessibilityRole="button" accessibilityLabel={`Delete ${p.name}`} hitSlop={8} style={({ pressed }) => [styles.smallButton, pressed && styles.pressed]}>
                <Text style={styles.deleteSmall}>Delete</Text>
              </Pressable>
            </View>
          ))
        )}
        <Button
          label="Add product"
          icon={OrderingIcons.plus}
          variant="secondary"
          onPress={() => setProductDraft({ id: null, supplierId: supplier.id, name: '', unit: 'each', packSize: '', price: null })}
        />
      </Card>

      <Card title="Past orders" icon={OrderingIcons.truck}>
        {orders.length === 0 ? (
          <Text style={styles.muted}>No orders to {supplier.name} yet.</Text>
        ) : (
          orders.map((o, n) => (
            <Pressable
              key={o.id}
              onPress={() => router.push({ pathname: '/hospitality/order/[id]', params: { id: o.id } })}
              accessibilityRole="button"
              style={({ pressed }) => [styles.orderRow, n > 0 && styles.divider, pressed && styles.pressed]}>
              <View style={styles.flex}>
                <Text style={styles.value}>{o.number}</Text>
                <Text style={styles.muted}>
                  {formatShortDate(new Date(o.sentAt ?? o.createdAt))} · {itemsText(o.items.length)}
                </Text>
              </View>
              <OrderStatusBadge status={o.status} />
              <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={14} />
            </Pressable>
          ))
        )}
      </Card>

      {error && <Text style={styles.error}>{error}</Text>}
      <Pressable onPress={() => setConfirmDelete(true)} accessibilityRole="button" style={styles.deleteButton} hitSlop={6}>
        <Text style={styles.deleteText}>Delete supplier</Text>
      </Pressable>

      <SupplierSheet initial={editing} onClose={() => setEditing(null)} />
      <ProductSheet initial={productDraft} onClose={() => setProductDraft(null)} />
      <ConfirmDialog
        visible={!!deletingProduct}
        message={`Take ${deletingProduct?.name ?? 'this product'} off ${supplier.name}’s list? Past orders keep it.`}
        confirmLabel="Delete"
        onConfirm={async () => {
          const p = deletingProduct;
          setDeletingProduct(null);
          if (!p) return;
          const problem = await deleteProduct(p);
          if (problem) setError(problem);
        }}
        onCancel={() => setDeletingProduct(null)}
      />
      <ConfirmDialog
        visible={confirmDelete}
        message={`Delete ${supplier.name}? Their ingredients stay (with no usual supplier), and past orders are kept.`}
        confirmLabel="Delete"
        onConfirm={async () => {
          setConfirmDelete(false);
          const problem = await deleteSupplier(supplier.id);
          if (problem) setError(problem);
          else goBack('/hospitality/suppliers');
        }}
        onCancel={() => setConfirmDelete(false)}
      />
    </OwnerScreen>
  );
}

function Line({ label, value, onPress }: { label: string; value: string; onPress?: () => void }) {
  const body = (
    <>
      <Text style={styles.label}>{label}</Text>
      <Text style={[styles.value, onPress && styles.link]}>{value}</Text>
    </>
  );
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="link" style={({ pressed }) => [styles.detail, pressed && styles.pressed]}>
      {body}
    </Pressable>
  ) : (
    <View style={styles.detail}>{body}</View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  pressed: { opacity: 0.7 },
  detail: { gap: 2, paddingVertical: Spacing.one },
  label: { color: C.textSecondary, fontSize: 13, fontWeight: '600' },
  value: { color: C.text, fontSize: 16, fontWeight: '600' },
  link: { color: C.accent },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  error: { color: C.danger, fontSize: 14, fontWeight: '600' },
  productRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two, minHeight: 60 },
  smallButton: { minHeight: 40, paddingHorizontal: Spacing.two, justifyContent: 'center' },
  deleteSmall: { color: C.danger, fontSize: 15, fontWeight: '600' },
  orderRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two + 2, minHeight: 56 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  edit: { minHeight: 40, paddingHorizontal: Spacing.two, justifyContent: 'center' },
  editText: { color: C.accent, fontSize: 16, fontWeight: '700' },
  deleteButton: { alignItems: 'center', paddingVertical: Spacing.three },
  deleteText: { color: C.danger, fontSize: 16, fontWeight: '600' },
});
