// NexGain E-commerce: Products (tab).
//   Each product: photo, name, SKU / barcode, category, price (and compare-at),
//   cost / landed cost, profit + margin %, channels with their own price,
//   status (active / draft / archived), stock (or its stock mode).
//   Search, filters (status, category, stock mode, low stock), select several
//   for bulk edit (price, category, status), CSV import / export, and links to
//   Stock, the profit calculator and categories. 30 shown at a time.
import { Image } from 'expo-image';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Badge, Button, Card, EmptyState, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { formatMoney } from '@/data/payroll';
import { businessUsesGst } from '@/data/super-rules';
import { shareTextFile } from '@/lib/share-file';
import { router } from '@/lib/nav';
import { importProducts, parseCsv } from '@/systems/retail/data/csv-import';
import { useCategories } from '@/systems/retail/data/retail';
import { productPhotoUrl, shopBarcodes, newBarcode, useProducts, useStockLevels, useStockLoad, useSuppliers, type Product } from '@/systems/retail/data/stock';

import { EcIcons, ecStyles as s, Pills } from '../components/ec-ui';
import { Chips, NumberField, PickField } from '../components/ec-form';
import {
  bulkEditProducts,
  productExtra,
  productsCsv,
  saveEcProduct,
  sellable,
  STATUS_LABEL,
  STOCK_MODES,
  stockModeLabel,
  unitProfit,
  useCatalog,
  variantCost,
  type EcStatus,
  type StockMode,
} from '../data/catalog';
import { useEcommerce } from '../data/ecommerce';

type StatusFilter = EcStatus | 'all';
const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
  { id: 'active', label: 'Active' },
  { id: 'draft', label: 'Drafts' },
  { id: 'archived', label: 'Archived' },
  { id: 'all', label: 'All' },
];
const PAGE = 30;

export function EcommerceProductsScreen() {
  const products = useProducts();
  const load = useStockLoad();
  const levels = useStockLevels();
  const catalog = useCatalog();
  const categories = useCategories();
  const suppliers = useSuppliers();
  const ec = useEcommerce();
  const usesGst = businessUsesGst(useBusiness());

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('active');
  const [category, setCategory] = useState<string | null>(null);
  const [mode, setMode] = useState<StockMode | null>(null);
  const [lowOnly, setLowOnly] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const list = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return products
      .filter((p) => {
        const x = productExtra(catalog, p.id);
        if (status !== 'all' && x.status !== status) return false;
        if (category && p.categoryId !== category) return false;
        if (mode && x.stockMode !== mode) return false;
        if (lowOnly) {
          const q = p.variants.reduce((t, v) => t + (sellable(catalog, levels, p, v.id) ?? Infinity), 0);
          if (!(q <= p.lowStockLevel)) return false;
        }
        const text = [p.name, p.sku, p.barcode, p.brand, ...p.variants.flatMap((v) => [v.sku, v.barcode, v.size, v.colour])].join(' ').toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [products, catalog, levels, search, status, category, mode, lowOnly]);

  // A new search or filter starts from the top of the list again.
  const filterKey = [search, status, category, mode, lowOnly].join('|');
  const [lastFilter, setLastFilter] = useState(filterKey);
  if (filterKey !== lastFilter) {
    setLastFilter(filterKey);
    setShown(PAGE);
  }

  const categoryName = (id: string | null) => categories.find((c) => c.id === id)?.name ?? '';
  const supplierName = (id: string | null) => suppliers.find((x) => x.id === id)?.name ?? '';

  async function exportCsv() {
    const csv = productsCsv(products, catalog, levels, { category: categoryName, supplier: supplierName });
    await shareTextFile(csv, 'NexGain products.csv', 'text/csv').catch(() => setMessage('Couldn’t share the file.'));
  }

  async function importCsv() {
    setMessage(null);
    const picked = await DocumentPicker.getDocumentAsync({ type: ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', '*/*'], copyToCacheDirectory: true });
    if (picked.canceled || !picked.assets?.[0]) return;
    setImporting(true);
    try {
      const uri = picked.assets[0].uri;
      const text = Platform.OS === 'web' ? await (await fetch(uri)).text() : await new File(uri).text();
      const result = importProducts(parseCsv(text));
      let added = 0;
      const problems = [...result.problems];
      const taken = shopBarcodes();
      for (const p of result.products) {
        const existing = products.find((x) => x.name.trim().toLowerCase() === p.name.trim().toLowerCase());
        if (existing) {
          problems.push(`“${p.name}” is already in your products, so it was skipped.`);
          continue;
        }
        const r = await saveEcProduct(
          {
            id: null,
            name: p.name,
            sku: '',
            barcode: p.barcode || newBarcode(taken),
            barcodeGenerated: !p.barcode,
            categoryId: categories.find((c) => c.name.toLowerCase() === p.category.toLowerCase())?.id ?? null,
            brand: p.brand,
            description: p.description,
            supplierId: suppliers.find((x) => x.name.toLowerCase() === p.supplier.toLowerCase())?.id ?? null,
            costPrice: p.costPrice,
            sellPrice: p.sellPrice,
            gstIncluded: p.gstIncluded,
            lowStockLevel: p.lowStockLevel,
            storeId: null,
            photos: [],
            variants: p.variants.map((v) => ({
              id: null,
              size: v.size,
              colour: v.colour,
              sku: v.sku,
              barcode: v.barcode,
              startingStock: v.stock,
              price: null,
              cost: null,
              compareAt: null,
              stockMode: null,
              weightGrams: null,
              channelPrices: {},
            })),
            status: 'active',
            compareAt: null,
            landedCost: null,
            stockMode: 'tracked',
            digitalUrl: '',
            preorderShipDate: null,
            isBundle: false,
            productType: 'physical',
            weightGrams: null,
            bundle: [],
            materials: [],
          },
          null,
        );
        if ('error' in r) problems.push(`${p.name}: ${r.error}`);
        else added++;
      }
      setMessage(`${added} product${added === 1 ? '' : 's'} added.${problems.length ? ` ${problems.slice(0, 3).join(' ')}${problems.length > 3 ? ` (+${problems.length - 3} more)` : ''}` : ''}`);
    } catch {
      setMessage('That file couldn’t be read. Save it as CSV and try again.');
    } finally {
      setImporting(false);
    }
  }

  function toggle(id: string) {
    setSelected((sel) => {
      const next = new Set(sel);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <OwnerScreen>
      <PageHeader
        title="Products"
        subtitle={`${products.filter((p) => productExtra(catalog, p.id).status === 'active').length} active · what you sell and your stock`}
        right={
          <Pressable onPress={() => router.push({ pathname: '/ecommerce/product/[id]', params: { id: 'new' } } as never)} accessibilityRole="button" accessibilityLabel="Add product" style={({ pressed }) => [s.addButton, pressed && s.pressed]}>
            <Icon name={EcIcons.plus} color={C.onAccent} size={14} />
            <Text style={s.addText}>Add</Text>
          </Pressable>
        }
      />
      {ec.notReady ? <Text style={s.warn}>E-commerce isn’t switched on yet: the database updates haven’t been run.</Text> : null}

      <View style={styles.links}>
        <LinkPill label="Stock" onPress={() => router.push('/ecommerce/stock' as never)} />
        <LinkPill label="Suppliers & POs" onPress={() => router.push('/ecommerce/suppliers' as never)} />
        <LinkPill label="Profit calculator" onPress={() => router.push('/ecommerce/profit-calculator' as never)} />
        <LinkPill label="Categories" onPress={() => router.push('/ecommerce/categories' as never)} />
        <LinkPill label="Export CSV" onPress={exportCsv} />
        <LinkPill label={importing ? 'Importing…' : 'Import CSV'} onPress={importing ? () => {} : importCsv} />
      </View>
      {message ? <Text style={s.muted}>{message}</Text> : null}

      <View style={s.search}>
        <Icon name={EcIcons.search} color={C.textSecondary} size={16} />
        <TextInput value={search} onChangeText={setSearch} placeholder="Search name, SKU or barcode" placeholderTextColor={C.textSecondary} accessibilityLabel="Search products" autoCorrect={false} style={s.searchInput} />
      </View>
      <Pills options={STATUS_FILTERS} value={status} onChange={setStatus} />
      <View style={styles.filters}>
        <View style={s.flex}>
          <PickField label="Category" value={category} options={categories.map((c) => ({ id: c.id, label: c.name }))} onChange={setCategory} allowNone="All categories" />
        </View>
        <View style={s.flex}>
          <PickField label="Stock mode" value={mode} options={STOCK_MODES.map((m) => ({ id: m.id, label: m.label }))} onChange={(v) => setMode(v as StockMode | null)} allowNone="All" />
        </View>
      </View>
      <View style={s.row}>
        <Pressable onPress={() => setLowOnly(!lowOnly)} accessibilityRole="checkbox" accessibilityState={{ checked: lowOnly }} style={[styles.toggle, lowOnly && styles.toggleOn]}>
          <Text style={[styles.toggleText, lowOnly && styles.toggleTextOn]}>Low stock only</Text>
        </Pressable>
        <View style={s.flex} />
        <Pressable
          onPress={() => {
            setSelecting(!selecting);
            setSelected(new Set());
          }}
          accessibilityRole="button"
          hitSlop={8}>
          <Text style={styles.link}>{selecting ? 'Done' : 'Select'}</Text>
        </Pressable>
      </View>
      {selecting ? (
        <View style={s.row}>
          <Text style={[s.muted, s.flex]}>{selected.size} selected</Text>
          <Pressable onPress={() => setSelected(new Set(list.map((p) => p.id)))} hitSlop={8} accessibilityRole="button">
            <Text style={styles.link}>All {list.length}</Text>
          </Pressable>
          <Pressable onPress={() => selected.size && setBulkOpen(true)} hitSlop={8} accessibilityRole="button" disabled={!selected.size}>
            <Text style={[styles.link, !selected.size && s.muted]}>Bulk edit</Text>
          </Pressable>
        </View>
      ) : null}

      {load === 'loading' && products.length === 0 ? (
        <ActivityIndicator color={C.accent} />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState icon={EcIcons.products} message={products.length ? 'No products match.' : 'No products yet. Add your first product, import a CSV, or connect your store to bring them in.'} />
        </Card>
      ) : (
        <View style={s.listCard}>
          {list.slice(0, shown).map((p, n) => (
            <ProductRow
              key={p.id}
              product={p}
              first={n === 0}
              usesGst={usesGst}
              categoryName={categoryName(p.categoryId)}
              selecting={selecting}
              selected={selected.has(p.id)}
              onPress={() => (selecting ? toggle(p.id) : router.push({ pathname: '/ecommerce/product/[id]', params: { id: p.id } } as never))}
            />
          ))}
        </View>
      )}
      {list.length > shown ? (
        <Pressable onPress={() => setShown(shown + PAGE)} accessibilityRole="button" style={({ pressed }) => [s.more, pressed && s.pressed]}>
          <Text style={s.moreText}>Show more ({list.length - shown} left)</Text>
        </Pressable>
      ) : null}

      <BulkSheet visible={bulkOpen} ids={[...selected]} onClose={() => setBulkOpen(false)} onDone={(text) => {
        setBulkOpen(false);
        setSelecting(false);
        setSelected(new Set());
        setMessage(text);
      }} />
    </OwnerScreen>
  );
}

function LinkPill({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.linkPill, pressed && s.pressed]}>
      <Text style={styles.linkPillText}>{label}</Text>
    </Pressable>
  );
}

function ProductPhoto({ path }: { path: string | undefined }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (path) productPhotoUrl(path).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [path]);
  return (
    <View style={styles.thumb}>
      {url ? <Image source={{ uri: url }} style={styles.thumbImage} contentFit="cover" accessibilityIgnoresInvertColors /> : <Icon name={EcIcons.products} color={C.accent} size={18} />}
    </View>
  );
}

function ProductRow({
  product: p,
  first,
  usesGst,
  categoryName,
  selecting,
  selected,
  onPress,
}: {
  product: Product;
  first: boolean;
  usesGst: boolean;
  categoryName: string;
  selecting: boolean;
  selected: boolean;
  onPress: () => void;
}) {
  const catalog = useCatalog();
  const levels = useStockLevels();
  const ec = useEcommerce();
  const x = productExtra(catalog, p.id);
  const firstVariant = p.variants[0];
  const cost = firstVariant ? variantCost(catalog, p, firstVariant.id) : (x.landedCost ?? p.costPrice);
  const profit = unitProfit(p.sellPrice, cost, p.gstIncluded, usesGst);
  const stock = p.variants.reduce<number | null>((t, v) => {
    const q = sellable(catalog, levels, p, v.id);
    return q === null || t === null ? null : t + q;
  }, 0);
  const channels = [...new Set(catalog.channelPrices.filter((cp) => p.variants.some((v) => v.id === cp.variantId)).map((cp) => cp.channelId))]
    .map((id) => ec.channels.find((c) => c.id === id)?.name)
    .filter(Boolean);
  const low = stock !== null && stock <= p.lowStockLevel;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${p.name}${selecting ? (selected ? ', selected' : ', not selected') : ''}`} style={({ pressed }) => [styles.row, !first && s.divider, pressed && s.pressed]}>
      {selecting ? (
        <View style={[styles.check, selected && styles.checkOn]}>{selected ? <Icon name={{ ios: 'checkmark', android: 'check', web: 'check' }} color={C.onAccent} size={12} /> : null}</View>
      ) : null}
      <ProductPhoto path={p.photos[0]} />
      <View style={s.flex}>
        <View style={s.row}>
          <Text style={[s.title, s.flex]} numberOfLines={1}>
            {p.name}
          </Text>
          <Text style={s.title}>{p.sellPrice != null ? formatMoney(p.sellPrice) : '–'}</Text>
        </View>
        <Text style={s.small} numberOfLines={1}>
          {[p.sku || firstVariant?.sku, categoryName, p.variants.length > 1 ? `${p.variants.length} variants` : null, x.compareAt ? `was ${formatMoney(x.compareAt)}` : null]
            .filter(Boolean)
            .join(' · ') || 'No SKU'}
        </Text>
        <Text style={s.small} numberOfLines={1}>
          {cost != null ? `Cost ${formatMoney(cost)}${x.landedCost != null ? ' (landed)' : ''}` : 'No cost yet'}
          {profit ? ` · Profit ${formatMoney(profit.profit)} (${profit.margin}%)` : ''}
          {channels.length ? ` · ${channels.join(', ')}` : ''}
        </Text>
        <View style={[s.row, styles.tags]}>
          {x.status !== 'active' ? <Badge label={STATUS_LABEL[x.status]} tone="neutral" /> : null}
          {x.isBundle ? <Badge label="Bundle" tone="info" /> : null}
          {stock === null ? (
            <Badge label={stockModeLabel(x.stockMode)} tone="info" />
          ) : (
            <Badge label={`${stock} in stock`} tone={stock <= 0 ? 'danger' : low ? 'warning' : 'success'} />
          )}
        </View>
      </View>
    </Pressable>
  );
}

function BulkSheet({ visible, ids, onClose, onDone }: { visible: boolean; ids: string[]; onClose: () => void; onDone: (message: string) => void }) {
  const insets = useSafeAreaInsets();
  const categories = useCategories();
  const [what, setWhat] = useState<'price' | 'category' | 'status'>('price');
  const [priceMode, setPriceMode] = useState<'percent' | 'set'>('percent');
  const [value, setValue] = useState<number | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [status, setStatus] = useState<EcStatus>('active');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function apply() {
    setError(null);
    if (what === 'price' && value === null) return setError('Enter the price change.');
    setBusy(true);
    const e = await bulkEditProducts(
      ids,
      what === 'price' ? { price: { mode: priceMode, value: value ?? 0 } } : what === 'category' ? { categoryId: category } : { status },
    );
    setBusy(false);
    if (e) return setError(e);
    onDone(`${ids.length} product${ids.length === 1 ? '' : 's'} updated.`);
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
        <Text style={styles.sheetTitle}>Bulk edit {ids.length} product{ids.length === 1 ? '' : 's'}</Text>
        <Chips options={[{ id: 'price', label: 'Price' }, { id: 'category', label: 'Category' }, { id: 'status', label: 'Status' }]} value={what} onChange={setWhat} />
        {what === 'price' ? (
          <>
            <Chips options={[{ id: 'percent', label: 'Up / down by %' }, { id: 'set', label: 'Set a new price' }]} value={priceMode} onChange={setPriceMode} />
            <NumberField label={priceMode === 'percent' ? 'Change by % (e.g. 10 or -15)' : 'New price ($, incl. GST)'} value={value} onChange={setValue} />
          </>
        ) : what === 'category' ? (
          <PickField label="Category" value={category} options={categories.map((c) => ({ id: c.id, label: c.name }))} onChange={setCategory} allowNone="No category" />
        ) : (
          <Chips options={(['active', 'draft', 'archived'] as const).map((id) => ({ id, label: STATUS_LABEL[id] }))} value={status} onChange={setStatus} />
        )}
        {error ? <Text style={s.danger}>{error}</Text> : null}
        <Button label={busy ? 'Saving…' : 'Apply'} onPress={apply} disabled={busy} />
        <Button label="Cancel" variant="secondary" onPress={onClose} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  linkPill: { minHeight: 34, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.pill, backgroundColor: C.accentSoft, justifyContent: 'center' },
  linkPillText: { color: C.accent, fontSize: 13, fontWeight: '700' },
  filters: { flexDirection: 'row', gap: Spacing.two },
  toggle: { minHeight: 34, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.pill, borderWidth: 1, borderColor: C.border, justifyContent: 'center' },
  toggleOn: { borderColor: C.warning, backgroundColor: C.warningSoft },
  toggleText: { color: C.text, fontSize: 13, fontWeight: '600' },
  toggleTextOn: { color: C.warning },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, paddingVertical: Spacing.three - 4 },
  tags: { marginTop: 4, flexWrap: 'wrap' },
  thumb: { width: 52, height: 52, borderRadius: 10, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  thumbImage: { width: 52, height: 52 },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: C.inputBorder, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: C.accent, borderColor: C.accent },
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: { borderTopLeftRadius: Radius.large, borderTopRightRadius: Radius.large, backgroundColor: C.background, padding: Spacing.three, gap: Spacing.three - 4 },
  sheetTitle: { color: C.text, fontSize: 18, fontWeight: '700' },
});
