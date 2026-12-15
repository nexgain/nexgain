// NexGain E-commerce: Products (tab). The business's products (NexGain
// Retail's products table), A–Z, 30 at a time, with a search box. Adding and
// editing products, variants, stock and syncing to stores come in a later update.
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Card, EmptyState, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';

import { EcIcons, ecStyles as s } from '../components/ec-ui';
import { loadProductsPage, PRODUCT_TYPE_LABEL, type EcProduct } from '../data/ecommerce';

export function EcommerceProductsScreen() {
  const [search, setSearch] = useState('');
  const [products, setProducts] = useState<EcProduct[]>([]);
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async (term: string) => {
    const n = ++request.current;
    const r = await loadProductsPage(term, 0);
    if (n !== request.current) return;
    setProducts(r.products);
    setPage(0);
    setMore(r.more);
    setError(r.error);
    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load(search);
      // Searching reloads on its own (below).
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load]),
  );

  // Search a moment after typing stops.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => load(search), 300);
    return () => clearTimeout(t);
  }, [search, load]);

  async function loadMore() {
    const n = request.current;
    const r = await loadProductsPage(search, page + 1);
    if (n !== request.current) return;
    setPage(page + 1);
    setProducts((list) => [...list, ...r.products.filter((p) => !list.some((x) => x.id === p.id))]);
    setMore(r.more);
  }

  return (
    <OwnerScreen>
      <PageHeader
        title="Products"
        subtitle="What you sell, and how much stock you have."
        right={
          <Pressable onPress={() => router.push('/ecommerce/new-product' as never)} accessibilityRole="button" accessibilityLabel="Add product" style={({ pressed }) => [s.addButton, pressed && s.pressed]}>
            <Icon name={EcIcons.plus} color={C.onAccent} size={14} />
            <Text style={s.addText}>Add</Text>
          </Pressable>
        }
      />
      <View style={s.search}>
        <Icon name={EcIcons.search} color={C.textSecondary} size={16} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search products"
          placeholderTextColor={C.textSecondary}
          accessibilityLabel="Search products"
          autoCorrect={false}
          style={s.searchInput}
        />
      </View>
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={C.accent} />
        </View>
      ) : products.length === 0 ? (
        <Card>
          <EmptyState
            icon={EcIcons.products}
            message={search.trim() ? 'No products match your search.' : 'No products yet. Add your first product, or connect your store to bring them in.'}
          />
        </Card>
      ) : (
        <View style={s.listCard}>
          {products.map((p, n) => (
            <View key={p.id} style={[styles.row, n > 0 && s.divider]}>
              <View style={styles.thumb}>
                <Icon name={EcIcons.products} color={C.accent} size={18} />
              </View>
              <View style={s.flex}>
                <Text style={s.title} numberOfLines={1}>
                  {p.name}
                </Text>
                <Text style={s.small}>
                  {[PRODUCT_TYPE_LABEL[p.productType] ?? 'Physical', p.costPrice != null ? `Cost ${formatMoney(p.costPrice)}` : 'No cost yet'].join(' · ')}
                </Text>
              </View>
              <Text style={s.title}>{p.sellPrice != null ? formatMoney(p.sellPrice) : '–'}</Text>
            </View>
          ))}
        </View>
      )}
      {error ? <Text style={s.danger}>{error}</Text> : null}
      {more ? (
        <Pressable onPress={loadMore} accessibilityRole="button" style={({ pressed }) => [s.more, pressed && s.pressed]}>
          <Text style={s.moreText}>Load more</Text>
        </Pressable>
      ) : null}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: Spacing.five },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, paddingVertical: Spacing.three - 4, minHeight: 60 },
  thumb: { width: 40, height: 40, borderRadius: 10, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' },
});
