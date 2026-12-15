// NexGain E-commerce: product categories (Products › Categories). The same
// categories table NexGain Retail uses, preset at sign-up for the business type.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Button, Card, goBack, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { addCategory, deleteCategory, moveCategory, renameCategory, useCategories } from '@/systems/retail/data/retail';
import { useProducts } from '@/systems/retail/data/stock';

import { ecStyles as s } from '../components/ec-ui';

export function EcommerceCategoriesScreen() {
  const categories = useCategories();
  const products = useProducts();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (p: Promise<string | null>) => setError(await p);

  return (
    <OwnerScreen>
      <PageHeader title="Categories" subtitle="The groups your products go in." onBack={() => goBack('/ecommerce/products' as never)} />
      <Card>
        {categories.length === 0 ? <Text style={s.muted}>No categories yet.</Text> : null}
        {categories.map((c, i) => {
          const count = products.filter((p) => p.categoryId === c.id && !p.archived).length;
          return (
            <View key={c.id} style={[styles.row, i > 0 && s.divider]}>
              {editing?.id === c.id ? (
                <View style={s.flex}>
                  <TextField value={editing.name} onChangeText={(n) => setEditing({ ...editing, name: n })} maxLength={60} accessibilityLabel="Category name" />
                </View>
              ) : (
                <Text style={[s.title, s.flex]}>
                  {c.name} <Text style={s.small}>· {count}</Text>
                </Text>
              )}
              {editing?.id === c.id ? (
                <Pressable onPress={() => run(renameCategory(c.id, editing.name)).then(() => setEditing(null))} hitSlop={8} accessibilityRole="button">
                  <Text style={styles.link}>Save</Text>
                </Pressable>
              ) : (
                <>
                  <Pressable onPress={() => run(moveCategory(c.id, -1))} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Move ${c.name} up`}>
                    <Icon name={{ ios: 'chevron.up', android: 'expand_less', web: 'expand_less' }} color={C.textSecondary} size={14} />
                  </Pressable>
                  <Pressable onPress={() => setEditing({ id: c.id, name: c.name })} hitSlop={6} accessibilityRole="button">
                    <Text style={styles.link}>Rename</Text>
                  </Pressable>
                  <Pressable onPress={() => (count ? setError(`Move ${count} product${count === 1 ? '' : 's'} out of ${c.name} first.`) : run(deleteCategory(c.id)))} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Delete ${c.name}`}>
                    <Icon name={{ ios: 'trash', android: 'delete', web: 'delete' }} color={C.danger} size={16} />
                  </Pressable>
                </>
              )}
            </View>
          );
        })}
      </Card>
      <Card title="Add a category">
        <FormField label="Name">
          <TextField value={name} onChangeText={setName} maxLength={60} placeholder="e.g. Gift sets" accessibilityLabel="New category name" />
        </FormField>
        <Button
          label="Add category"
          onPress={async () => {
            const e = await addCategory(name);
            setError(e);
            if (!e) setName('');
          }}
        />
      </Card>
      {error ? <Text style={s.danger}>{error}</Text> : null}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, paddingVertical: Spacing.two + 2, minHeight: 52 },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
});
