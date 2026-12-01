// NexGain Hospitality (restaurants and cafes): the Ingredients card on a menu
// item. "Add Ingredient" searches the ingredients already saved (so Burger Bun
// is saved once and used by every item that has it), or creates a new one.
// Each ingredient shows the supplier(s) it's bought from: tap it to change
// them (more than one is fine), or "Assign supplier" when it has none. Linking
// a supplier adds the ingredient to their "Products they sell".
// For a new menu item (not saved yet) the ingredients are kept here and linked
// when it's saved. Not stock tracking: it's only used to order ingredients in.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Card } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { AssignSupplierSheet, IngredientPicker, IngredientSheet, OrderingIcons } from '@/systems/hospitality/components/owner/ordering-ui';
import {
  ingredientsOf,
  linkIngredient,
  suppliersOf,
  unlinkIngredient,
  useFoodSuppliers,
  useHasOrdering,
  useIngredientLinks,
  useIngredients,
  useIngredientSuppliers,
  type Ingredient,
  type IngredientDraft,
} from '@/systems/hospitality/data/ordering';

export function MenuItemIngredients({
  menuItemId,
  pending,
  onPendingChange,
}: {
  /** The saved menu item, or null for a new one. */
  menuItemId: string | null;
  /** New menu item: the ingredient ids to link once it's saved. */
  pending: string[];
  onPendingChange: (ids: string[]) => void;
}) {
  const on = useHasOrdering();
  const ingredients = useIngredients();
  const links = useIngredientLinks();
  const bought = useIngredientSuppliers();
  const suppliers = useFoodSuppliers();
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<IngredientDraft | null>(null);
  const [assigning, setAssigning] = useState<Ingredient | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!on) return null;

  const linked = menuItemId ? ingredientsOf(menuItemId, ingredients, links) : ingredients.filter((i) => pending.includes(i.id));
  const fromText = (i: Ingredient) =>
    suppliersOf(i.id, bought)
      .map((id) => suppliers.find((s) => s.id === id)?.name)
      .filter(Boolean)
      .join(', ');

  async function add(ingredientId: string) {
    setError(null);
    if (!menuItemId) return onPendingChange([...new Set([...pending, ingredientId])]);
    const problem = await linkIngredient(menuItemId, ingredientId);
    if (problem) setError(problem);
  }

  async function remove(ingredientId: string) {
    setError(null);
    if (!menuItemId) return onPendingChange(pending.filter((id) => id !== ingredientId));
    const problem = await unlinkIngredient(menuItemId, ingredientId);
    if (problem) setError(problem);
  }

  return (
    <Card title="Ingredients" icon={OrderingIcons.ingredient}>
      <Text style={styles.muted}>What goes into it, and who you buy it from, so you can order it. (Not stock tracking.)</Text>
      {linked.length === 0 ? (
        <Text style={styles.empty}>No ingredients yet.</Text>
      ) : (
        <View>
          {linked.map((i, n) => {
            const from = fromText(i);
            return (
              <View key={i.id} style={[styles.row, n > 0 && styles.divider]}>
                <Pressable
                  onPress={() => setEditing({ id: i.id, name: i.name, unit: i.unit, supplierIds: suppliersOf(i.id, bought) })}
                  accessibilityRole="button"
                  accessibilityLabel={`Edit ${i.name}`}
                  style={({ pressed }) => [styles.flex, pressed && styles.pressed]}>
                  <Text style={styles.name}>{i.name}</Text>
                  <Text style={[styles.muted, !from && styles.warning]}>{from ? `From ${from} · ${i.unit}` : `No supplier yet · ${i.unit}`}</Text>
                </Pressable>
                {!from && (
                  <Pressable onPress={() => setAssigning(i)} accessibilityRole="button" accessibilityLabel={`Assign supplier for ${i.name}`} style={({ pressed }) => [styles.assign, pressed && styles.pressed]}>
                    <Text style={styles.assignText}>Assign supplier</Text>
                  </Pressable>
                )}
                <Pressable onPress={() => remove(i.id)} accessibilityRole="button" accessibilityLabel={`Take ${i.name} off this item`} hitSlop={8} style={({ pressed }) => [styles.remove, pressed && styles.pressed]}>
                  <Text style={styles.removeText}>Remove</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      )}
      {error && <Text style={styles.error}>{error}</Text>}
      <Button label="Add Ingredient" icon={OrderingIcons.plus} variant="secondary" onPress={() => setPicking(true)} />
      <IngredientPicker visible={picking} exclude={linked.map((i) => i.id)} onPick={(i) => add(i.id)} onClose={() => setPicking(false)} />
      <IngredientSheet initial={editing} onClose={() => setEditing(null)} />
      <AssignSupplierSheet ingredient={assigning} onClose={() => setAssigning(null)} />
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  pressed: { opacity: 0.7 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  warning: { color: C.warning, fontWeight: '600' },
  empty: { color: C.textSecondary, fontSize: 15, paddingVertical: Spacing.one },
  error: { color: C.danger, fontSize: 14, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two, minHeight: 60 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  name: { color: C.text, fontSize: 17, fontWeight: '600' },
  assign: { minHeight: 40, paddingHorizontal: Spacing.two + 2, borderRadius: Radius.medium, justifyContent: 'center', backgroundColor: C.accent },
  assignText: { color: C.onAccent, fontSize: 14, fontWeight: '700' },
  remove: { minHeight: 40, paddingHorizontal: Spacing.two, justifyContent: 'center' },
  removeText: { color: C.danger, fontSize: 15, fontWeight: '600' },
});
