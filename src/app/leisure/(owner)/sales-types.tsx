import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { TextField } from '@/components/owner/form';
import { Button, Card, EmptyState, goBack, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { MenuIcons } from '@/systems/hospitality/components/owner/menu-ui';
import {
  addCategory,
  deleteCategory,
  moveCategory,
  renameCategory,
  useMenuCategories,
  useSales,
  type MenuCategory,
} from '@/systems/hospitality/data/menu';

// Sales types (NexGain Entertainment & Leisure): how the venue's income is
// split (Lane hire, Shoe hire, Parties...). Rename, reorder, add or delete.
// They're saved as the menu_categories rows the shared sales engine uses.
// Past sales keep the name they were saved with, so changing one never changes old sales.
export default function SalesTypesScreen() {
  const categories = [...useMenuCategories()].sort((a, b) => a.sort - b.sort);
  const sales = useSales();
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<MenuCategory | null>(null);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
      return false;
    }
  }

  async function add() {
    if (await run(() => addCategory(newName))) setNewName('');
  }

  // How many sales included each type (by name).
  const countOf = (id: string) => {
    const name = categories.find((c) => c.id === id)?.name.toLowerCase() ?? '';
    return sales.filter((s) => s.lines.some((l) => (l.category || l.name).toLowerCase() === name)).length;
  };

  return (
    <OwnerScreen>
      <PageHeader title="Sales types" subtitle="How your income is split on Sales and Home, in the order they’re shown." onBack={() => goBack('/leisure/sales')} />

      <Card>
        {categories.length === 0 ? (
          <EmptyState icon={MenuIcons.category} message="No sales types yet. Add your first one below, e.g. Entry tickets or Parties." />
        ) : (
          <View>
            {categories.map((c, i) => (
              <CategoryRow
                key={c.id}
                category={c}
                count={countOf(c.id)}
                first={i === 0}
                last={i === categories.length - 1}
                onRename={(name) => run(() => renameCategory(c.id, name))}
                onMove={(d) => run(() => moveCategory(c.id, d))}
                onDelete={() => setDeleting(c)}
              />
            ))}
          </View>
        )}
      </Card>

      <Card title="Add a sales type" icon={MenuIcons.plus}>
        <TextField value={newName} onChangeText={setNewName} placeholder="e.g. Birthday parties" maxLength={60} onSubmitEditing={add} returnKeyType="done" accessibilityLabel="New sales type" />
        <Button label="Add sales type" onPress={add} disabled={!newName.trim()} />
      </Card>

      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}

      <ConfirmDialog
        visible={deleting !== null}
        message={
          deleting
            ? `Delete “${deleting.name}”? Past sales keep it; it just won’t be offered for new sales.`
            : ''
        }
        confirmLabel="Delete"
        onConfirm={() => {
          const c = deleting;
          setDeleting(null);
          if (c) run(() => deleteCategory(c.id));
        }}
        onCancel={() => setDeleting(null)}
      />
    </OwnerScreen>
  );
}

function CategoryRow({
  category,
  count,
  first,
  last,
  onRename,
  onMove,
  onDelete,
}: {
  category: MenuCategory;
  count: number;
  first: boolean;
  last: boolean;
  onRename: (name: string) => Promise<boolean>;
  onMove: (direction: -1 | 1) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(category.name);
  // Saved when the owner finishes typing (leaves the field or presses done).
  async function commit() {
    if (name.trim() === category.name) return;
    if (!(await onRename(name))) setName(category.name);
  }
  return (
    <View style={[styles.row, !first && styles.divider]}>
      <View style={styles.flex}>
        <TextField value={name} onChangeText={setName} onBlur={commit} onSubmitEditing={commit} returnKeyType="done" maxLength={60} accessibilityLabel={`Rename ${category.name}`} />
        <Text style={styles.muted}>
          {count === 0 ? 'No sales yet' : `In ${count} sale${count === 1 ? '' : 's'}`}
        </Text>
      </View>
      <IconButton icon={{ ios: 'chevron.up', android: 'keyboard_arrow_up', web: 'keyboard_arrow_up' }} label={`Move ${category.name} up`} disabled={first} onPress={() => onMove(-1)} />
      <IconButton icon={{ ios: 'chevron.down', android: 'keyboard_arrow_down', web: 'keyboard_arrow_down' }} label={`Move ${category.name} down`} disabled={last} onPress={() => onMove(1)} />
      <IconButton icon={{ ios: 'trash', android: 'delete', web: 'delete' }} label={`Delete ${category.name}`} onPress={onDelete} danger />
    </View>
  );
}

function IconButton({
  icon,
  label,
  onPress,
  disabled,
  danger,
}: {
  icon: React.ComponentProps<typeof Icon>['name'];
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [styles.iconButton, disabled && styles.disabled, pressed && styles.pressed]}>
      <Icon name={icon} color={danger ? C.danger : C.textSecondary} size={16} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 4 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.3 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: Spacing.two },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  iconButton: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  muted: { color: C.textSecondary, fontSize: 12 },
  error: { color: C.danger, fontSize: 13, fontWeight: '600' },
});
