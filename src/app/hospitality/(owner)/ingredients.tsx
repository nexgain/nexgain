import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { Button, Card, EmptyState, goBack, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { IngredientSheet, OrderingIcons, OrderingOnly, UnassignedIngredientsCard } from '@/systems/hospitality/components/owner/ordering-ui';
import { useMenuItems } from '@/systems/hospitality/data/menu';
import {
  deleteIngredient,
  menuItemsUsing,
  searchIngredients,
  suppliersOf,
  useFoodSuppliers,
  useIngredientLinks,
  useIngredients,
  useIngredientSuppliers,
  useOrderingLoaded,
  type Ingredient,
  type IngredientDraft,
} from '@/systems/hospitality/data/ordering';

// Ingredients & supplies (restaurants and cafes): every ingredient saved once
// for the whole business (Burger Bun is one ingredient, used by many menu
// items), plus things that aren't on the menu (napkins, cleaning products,
// takeaway containers), so anything can be ordered. Each has the unit it's
// ordered in and an optional usual supplier. Not stock tracking.
export default function IngredientsScreen() {
  return (
    <OrderingOnly title="Ingredients">
      <Ingredients />
    </OrderingOnly>
  );
}

function Ingredients() {
  const loaded = useOrderingLoaded();
  const ingredients = useIngredients();
  const links = useIngredientLinks();
  const suppliers = useFoodSuppliers();
  const bought = useIngredientSuppliers();
  const menuItems = useMenuItems();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<IngredientDraft | null>(null);
  const [deleting, setDeleting] = useState<Ingredient | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const shown = searchIngredients(ingredients, query);

  /** "each · From Fresh Bakery, Corner Co · In 3 menu items" */
  function detail(i: Ingredient) {
    const uses = menuItemsUsing(i.id, links).length;
    const from = suppliersOf(i.id, bought)
      .map((id) => suppliers.find((s) => s.id === id)?.name)
      .filter(Boolean)
      .join(', ');
    return [i.unit, from ? `From ${from}` : 'No supplier yet', uses ? `In ${uses} menu item${uses === 1 ? '' : 's'}` : 'Not on the menu'].join(' · ');
  }

  return (
    <OwnerScreen>
      <PageHeader
        title="Ingredients"
        subtitle="Everything you order in: ingredients and supplies. Each is saved once and can be used in many menu items."
        onBack={() => goBack('/hospitality/menu-items')}
      />
      <Button label="Add ingredient or supply" icon={OrderingIcons.plus} onPress={() => setEditing({ id: null, name: query.trim(), unit: 'each', supplierIds: [] })} />

      <View style={styles.search}>
        <Icon name={OrderingIcons.search} color={C.textSecondary} size={18} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search ingredients"
          placeholderTextColor={C.textMuted}
          autoCorrect={false}
          accessibilityLabel="Search ingredients"
          style={styles.searchInput}
        />
      </View>
      {message && <Text style={styles.error}>{message}</Text>}
      <UnassignedIngredientsCard />

      {!loaded ? (
        <ActivityIndicator color={C.accent} style={styles.loading} />
      ) : ingredients.length === 0 ? (
        <Card>
          <EmptyState
            icon={OrderingIcons.ingredient}
            message="No ingredients yet. Add them here, or on a menu item (tap it in Menu, then Add Ingredient). You can also add supplies like napkins."
          />
        </Card>
      ) : (
        <Card>
          {shown.map((i, n) => (
            <View key={i.id} style={[styles.row, n > 0 && styles.divider]}>
              <Pressable
                onPress={() => setEditing({ id: i.id, name: i.name, unit: i.unit, supplierIds: suppliersOf(i.id, bought) })}
                accessibilityRole="button"
                accessibilityLabel={`Edit ${i.name}`}
                style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}>
                <Text style={styles.name}>{i.name}</Text>
                <Text style={styles.muted}>{detail(i)}</Text>
              </Pressable>
              <Pressable onPress={() => setDeleting(i)} accessibilityRole="button" accessibilityLabel={`Delete ${i.name}`} hitSlop={6} style={({ pressed }) => [styles.delete, pressed && styles.pressed]}>
                <Text style={styles.deleteText}>Delete</Text>
              </Pressable>
            </View>
          ))}
          {shown.length === 0 && <Text style={styles.muted}>Nothing matches “{query.trim()}”.</Text>}
        </Card>
      )}

      <IngredientSheet initial={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        visible={!!deleting}
        message={`Delete ${deleting?.name ?? 'this ingredient'}? It’s taken off ${
          deleting && menuItemsUsing(deleting.id, links).length
            ? menuItemsUsing(deleting.id, links)
                .map((id) => menuItems.find((m) => m.id === id)?.name)
                .filter(Boolean)
                .join(', ')
            : 'your list'
        }. Past orders keep it.`}
        confirmLabel="Delete"
        onConfirm={async () => {
          const i = deleting;
          setDeleting(null);
          if (!i) return;
          setMessage(await deleteIngredient(i.id));
        }}
        onCancel={() => setDeleting(null)}
      />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  loading: { marginTop: Spacing.five },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    minHeight: 50,
    borderRadius: Radius.large - 4,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  searchInput: { flex: 1, color: C.text, fontSize: 16, paddingVertical: Spacing.two },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two + 2 },
  rowMain: { flex: 1, gap: 2, minHeight: 44, justifyContent: 'center' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  name: { color: C.text, fontSize: 17, fontWeight: '600' },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  error: { color: C.danger, fontSize: 14, fontWeight: '600' },
  delete: { minHeight: 40, paddingHorizontal: Spacing.two, justifyContent: 'center' },
  deleteText: { color: C.danger, fontSize: 15, fontWeight: '600' },
});
