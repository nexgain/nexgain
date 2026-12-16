// NexGain E-commerce: add or change a product (/ecommerce/product/[id], "new"
// for a new one; Home's "Add product" quick action opens it).
//   Photos, name, description, brand, category, supplier, status, stock mode
//   (track my stock / supplier holds it / print-on-demand / made to order /
//   digital / pre-order), digital link, pre-order ship date, price,
//   compare-at price, cost, landed cost, GST, weight, SKU and barcode (scan or
//   make one), variants (size, colour, SKU, barcode, price, cost, starting
//   stock, price per channel), bundle contents, raw materials, and a live
//   profit + margin preview.
import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Button, Card, goBack, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { formatMoney } from '@/data/payroll';
import { businessUsesGst } from '@/data/super-rules';
import { router } from '@/lib/nav';
import { BarcodeScanner } from '@/systems/retail/components/barcode-scanner';
import { useCategories } from '@/systems/retail/data/retail';
import { archiveProduct, newBarcode, productPhotoUrl, shopBarcodes, uploadProductPhoto, useProducts, useStockLevels, useSuppliers, variantStock } from '@/systems/retail/data/stock';

import { ecStyles as s } from '../components/ec-ui';
import { Chips, NumberField, PickField } from '../components/ec-form';
import {
  DEFAULT_PRODUCT_EXTRA,
  productExtra,
  saveEcProduct,
  STATUS_LABEL,
  STOCK_MODES,
  unitProfit,
  useCatalog,
  usesOwnStock,
  variantExtra,
  type EcProductDraft,
  type EcVariantDraft,
} from '../data/catalog';
import { channelsForVariant, publishToChannel, useChannelProducts } from '../data/channels';
import { useEcommerce } from '../data/ecommerce';

const blankVariant = (): EcVariantDraft => ({
  id: null,
  size: '',
  colour: '',
  sku: '',
  barcode: '',
  startingStock: 0,
  price: null,
  cost: null,
  compareAt: null,
  stockMode: null,
  weightGrams: null,
  channelPrices: {},
});

export function EcommerceProductEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const products = useProducts();
  const catalog = useCatalog();
  const isNew = !id || id === 'new';
  const product = isNew ? null : products.find((p) => p.id === id);
  if (!isNew && (!product || !catalog.loaded)) {
    return (
      <OwnerScreen>
        <PageHeader title="Product" onBack={() => goBack('/ecommerce/products' as never)} />
        {products.length === 0 || !catalog.loaded ? <ActivityIndicator color={C.accent} /> : <Text style={s.muted}>This product couldn’t be found.</Text>}
      </OwnerScreen>
    );
  }
  return <Form key={id ?? 'new'} productId={isNew ? null : id!} />;
}

function Form({ productId }: { productId: string | null }) {
  const products = useProducts();
  const catalog = useCatalog();
  const levels = useStockLevels();
  const categories = useCategories();
  const suppliers = useSuppliers();
  const ec = useEcommerce();
  const usesGst = businessUsesGst(useBusiness());
  const existing = productId ? products.find((p) => p.id === productId) ?? null : null;

  const [d, setD] = useState<EcProductDraft>(() => {
    if (!existing) {
      const mode = ec.settings.fulfilment.includes('digital') && ec.settings.fulfilment.length === 1 ? 'digital' : ec.settings.fulfilment.includes('dropshipping') && ec.settings.fulfilment.length === 1 ? 'supplier' : 'tracked';
      return {
        id: null,
        name: '',
        sku: '',
        barcode: '',
        barcodeGenerated: false,
        categoryId: null,
        brand: '',
        description: '',
        supplierId: null,
        costPrice: null,
        sellPrice: null,
        gstIncluded: true,
        lowStockLevel: 5,
        storeId: null,
        photos: [],
        variants: [blankVariant()],
        ...DEFAULT_PRODUCT_EXTRA,
        stockMode: mode,
        bundle: [],
        materials: [],
      };
    }
    const x = productExtra(catalog, existing.id);
    return {
      ...existing,
      ...x,
      variants: existing.variants.map((v) => {
        const vx = variantExtra(catalog, v.id);
        return {
          id: v.id,
          size: v.size,
          colour: v.colour,
          sku: v.sku,
          barcode: v.barcode,
          startingStock: 0,
          price: vx.price,
          cost: vx.cost,
          compareAt: vx.compareAt,
          stockMode: vx.stockMode,
          weightGrams: vx.weightGrams,
          channelPrices: Object.fromEntries(catalog.channelPrices.filter((cp) => cp.variantId === v.id).map((cp) => [cp.channelId, cp.price])),
        };
      }),
      bundle: catalog.bundles.filter((b) => b.bundleProductId === existing.id).map((b) => ({ variantId: b.variantId, quantity: b.quantity })),
      materials: catalog.productMaterials.filter((m) => m.productId === existing.id).map((m) => ({ materialId: m.materialId, quantity: m.quantity })),
    };
  });
  const [startStore, setStartStore] = useState<string | null>(catalog.locations[0]?.id ?? null);
  const [scanFor, setScanFor] = useState<number | 'product' | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openChannels, setOpenChannels] = useState<number | null>(null);
  const set = (c: Partial<EcProductDraft>) => setD((x) => ({ ...x, ...c }));
  const setVariant = (i: number, c: Partial<EcVariantDraft>) => setD((x) => ({ ...x, variants: x.variants.map((v, n) => (n === i ? { ...v, ...c } : v)) }));

  const channels = ec.channels;
  const ownStock = usesOwnStock(d.stockMode) && !d.isBundle;
  const cost = d.landedCost ?? d.costPrice;
  const profit = unitProfit(d.sellPrice, cost, d.gstIncluded, usesGst);
  const otherVariants = products
    .filter((p) => p.id !== productId && !productExtra(catalog, p.id).isBundle)
    .flatMap((p) => p.variants.map((v) => ({ id: v.id, label: [p.name, [v.size, v.colour].filter(Boolean).join(' / ')].filter(Boolean).join(' · '), detail: v.sku || p.sku })));

  async function addPhoto() {
    if (d.photos.length >= 6) return setError('Up to 6 photos per product.');
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7, allowsEditing: true, aspect: [1, 1] });
    if (r.canceled || !r.assets[0]) return;
    setUploading(true);
    try {
      const path = await uploadProductPhoto(r.assets[0].uri);
      set({ photos: [...d.photos, path] });
    } catch {
      setError('The photo couldn’t be uploaded. Check your connection and try again.');
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    setError(null);
    setBusy(true);
    const draft = { ...d, barcode: d.barcode.trim() || (productId ? d.barcode : ''), costPrice: d.costPrice };
    const r = await saveEcProduct(draft, startStore);
    setBusy(false);
    if ('error' in r) return setError(r.error);
    if (productId) goBack('/ecommerce/products' as never);
    else router.replace({ pathname: '/ecommerce/product/[id]', params: { id: r.id } } as never);
  }

  return (
    <OwnerScreen>
      <PageHeader title={productId ? d.name || 'Product' : 'Add product'} onBack={() => goBack('/ecommerce/products' as never)} />

      <Card title="Photos">
        <View style={styles.photos}>
          {d.photos.map((p, i) => (
            <Photo key={p} path={p} onRemove={() => set({ photos: d.photos.filter((_, n) => n !== i) })} />
          ))}
          {d.photos.length < 6 ? (
            <Pressable onPress={addPhoto} accessibilityRole="button" accessibilityLabel="Add photo" style={({ pressed }) => [styles.addPhoto, pressed && s.pressed]}>
              {uploading ? <ActivityIndicator color={C.accent} /> : <Icon name={{ ios: 'photo.badge.plus', android: 'add_a_photo', web: 'add_a_photo' }} color={C.accent} size={22} />}
            </Pressable>
          ) : null}
        </View>
      </Card>

      <Card title="Details">
        <FormField label="Name">
          <TextField value={d.name} onChangeText={(name) => set({ name })} placeholder="e.g. Vanilla soy candle 300g" maxLength={120} accessibilityLabel="Product name" />
        </FormField>
        <FormField label="Description">
          <TextField value={d.description} onChangeText={(description) => set({ description })} multiline maxLength={2000} placeholder="What it is, size, materials, care…" accessibilityLabel="Description" />
        </FormField>
        <FormField label="Brand">
          <TextField value={d.brand} onChangeText={(brand) => set({ brand })} maxLength={100} accessibilityLabel="Brand" />
        </FormField>
        <PickField label="Category" value={d.categoryId} options={categories.map((c) => ({ id: c.id, label: c.name }))} onChange={(categoryId) => set({ categoryId })} allowNone="No category" />
        <PickField label="Supplier" value={d.supplierId} options={suppliers.map((x) => ({ id: x.id, label: x.name }))} onChange={(supplierId) => set({ supplierId })} allowNone="No supplier" />
        <FormField label="Status">
          <Chips options={(['active', 'draft', 'archived'] as const).map((id) => ({ id, label: STATUS_LABEL[id] }))} value={d.status} onChange={(status) => set({ status })} />
        </FormField>
      </Card>

      <Card title="Stock">
        <SwitchRow label="This is a bundle / kit" hint="Selling it takes stock off each item inside." value={d.isBundle} onChange={(isBundle) => set({ isBundle })} />
        {!d.isBundle ? (
          <FormField label="Stock mode">
            <Chips options={STOCK_MODES.map((m) => ({ id: m.id, label: m.label }))} value={d.stockMode} onChange={(stockMode) => set({ stockMode })} />
            <Text style={styles.hint}>{STOCK_MODES.find((m) => m.id === d.stockMode)?.hint}</Text>
          </FormField>
        ) : null}
        {d.stockMode === 'digital' && !d.isBundle ? (
          <FormField label="Download link or file URL">
            <TextField value={d.digitalUrl} onChangeText={(digitalUrl) => set({ digitalUrl })} placeholder="https://…" autoCapitalize="none" keyboardType="url" accessibilityLabel="Download link" />
          </FormField>
        ) : null}
        {d.stockMode === 'preorder' && !d.isBundle ? (
          <FormField label="Expected ship date (YYYY-MM-DD)">
            <TextField value={d.preorderShipDate ?? ''} onChangeText={(t) => set({ preorderShipDate: t.trim() || null })} placeholder="2027-03-01" accessibilityLabel="Expected ship date" />
          </FormField>
        ) : null}
        {ownStock ? (
          <>
            <NumberField label="Low stock alert at" value={d.lowStockLevel} integer onChange={(n) => set({ lowStockLevel: n ?? 0 })} />
            {!productId && catalog.locations.length > 0 ? (
              <PickField label="Starting stock goes into" value={startStore} options={catalog.locations.map((l) => ({ id: l.id, label: l.name }))} onChange={setStartStore} />
            ) : null}
          </>
        ) : null}
        {d.stockMode !== 'digital' ? <NumberField label="Weight (grams, for shipping)" value={d.weightGrams} integer onChange={(weightGrams) => set({ weightGrams })} /> : null}
      </Card>

      <Card title="Price & profit">
        <NumberField label={`Price ($${usesGst ? ', incl. GST' : ''})`} value={d.sellPrice} onChange={(sellPrice) => set({ sellPrice })} />
        <NumberField label="Compare-at price (the “was” price, optional)" value={d.compareAt} onChange={(compareAt) => set({ compareAt })} />
        <NumberField label="Cost price (ex GST)" value={d.costPrice} onChange={(costPrice) => set({ costPrice })} />
        <NumberField
          label="Landed cost per unit (ex GST)"
          value={d.landedCost}
          onChange={(landedCost) => set({ landedCost })}
          hint="Cost + freight, duty and fees. Filled in automatically when you receive a purchase order."
        />
        {usesGst ? <SwitchRow label="Price includes GST" value={d.gstIncluded} onChange={(gstIncluded) => set({ gstIncluded })} /> : null}
        <View style={styles.profit}>
          <Text style={s.title}>{profit ? `Profit ${formatMoney(profit.profit)} per sale · ${profit.margin}% margin` : 'Add a price and cost to see your profit.'}</Text>
          <Text style={s.small}>Before shipping, fees and ads.</Text>
          <Pressable
            onPress={() => router.push({ pathname: '/ecommerce/profit-calculator', params: { price: String(d.sellPrice ?? ''), cost: String(cost ?? '') } } as never)}
            accessibilityRole="button"
            hitSlop={6}>
            <Text style={styles.link}>Open the full profit calculator</Text>
          </Pressable>
        </View>
      </Card>

      <Card title="SKU & barcode">
        <FormField label="SKU">
          <TextField value={d.sku} onChangeText={(sku) => set({ sku })} autoCapitalize="characters" maxLength={60} placeholder="e.g. CANDLE-VAN-300" accessibilityLabel="SKU" />
        </FormField>
        <FormField label="Barcode">
          <TextField value={d.barcode} onChangeText={(barcode) => set({ barcode, barcodeGenerated: false })} autoCapitalize="characters" placeholder={productId ? '' : 'Leave blank and NexGain makes one'} accessibilityLabel="Barcode" />
        </FormField>
        <View style={s.row}>
          <Pressable onPress={() => setScanFor('product')} accessibilityRole="button" hitSlop={6}>
            <Text style={styles.link}>Scan barcode</Text>
          </Pressable>
          <Pressable onPress={() => set({ barcode: newBarcode([...shopBarcodes(), ...d.variants.map((v) => v.barcode)]), barcodeGenerated: true })} accessibilityRole="button" hitSlop={6}>
            <Text style={styles.link}>Make a NexGain barcode</Text>
          </Pressable>
        </View>
      </Card>

      <Card title={`Variants (${d.variants.length})`}>
        <Text style={styles.hint}>Sizes, colours or scents. Leave size and colour blank for a product with just one version.</Text>
        {d.variants.map((v, i) => (
          <View key={v.id ?? `new-${i}`} style={[styles.variant, i > 0 && s.divider]}>
            <View style={styles.two}>
              <View style={s.flex}>
                <FormField label="Size">
                  <TextField value={v.size} onChangeText={(size) => setVariant(i, { size })} maxLength={40} accessibilityLabel={`Variant ${i + 1} size`} />
                </FormField>
              </View>
              <View style={s.flex}>
                <FormField label="Colour / option">
                  <TextField value={v.colour} onChangeText={(colour) => setVariant(i, { colour })} maxLength={40} accessibilityLabel={`Variant ${i + 1} colour`} />
                </FormField>
              </View>
            </View>
            <View style={styles.two}>
              <View style={s.flex}>
                <FormField label="SKU">
                  <TextField value={v.sku} onChangeText={(sku) => setVariant(i, { sku })} autoCapitalize="characters" maxLength={60} accessibilityLabel={`Variant ${i + 1} SKU`} />
                </FormField>
              </View>
              <View style={s.flex}>
                <FormField label="Barcode">
                  <TextField value={v.barcode} onChangeText={(barcode) => setVariant(i, { barcode })} autoCapitalize="characters" accessibilityLabel={`Variant ${i + 1} barcode`} />
                </FormField>
              </View>
            </View>
            <View style={styles.two}>
              <View style={s.flex}>
                <NumberField label="Price (blank = product’s)" value={v.price} onChange={(price) => setVariant(i, { price })} />
              </View>
              <View style={s.flex}>
                <NumberField label="Cost (blank = product’s)" value={v.cost} onChange={(cost) => setVariant(i, { cost })} />
              </View>
            </View>
            {v.id ? (
              <Text style={s.small}>{ownStock ? `${variantStock(levels, v.id)} in stock (change stock on the Stock page)` : 'No stock of your own'}</Text>
            ) : ownStock ? (
              <NumberField label="Starting stock" value={v.startingStock} integer onChange={(n) => setVariant(i, { startingStock: n ?? 0 })} />
            ) : null}
            <View style={s.row}>
              <Pressable onPress={() => setScanFor(i)} accessibilityRole="button" hitSlop={6}>
                <Text style={styles.link}>Scan</Text>
              </Pressable>
              {channels.length ? (
                <Pressable onPress={() => setOpenChannels(openChannels === i ? null : i)} accessibilityRole="button" hitSlop={6}>
                  <Text style={styles.link}>Price per channel{Object.values(v.channelPrices).some((x) => x != null) ? ' ✓' : ''}</Text>
                </Pressable>
              ) : null}
              {d.variants.length > 1 && (!v.id || variantStock(levels, v.id) === 0) ? (
                <Pressable onPress={() => set({ variants: d.variants.filter((_, n) => n !== i) })} accessibilityRole="button" hitSlop={6}>
                  <Text style={[styles.link, s.danger]}>Remove</Text>
                </Pressable>
              ) : null}
            </View>
            {openChannels === i
              ? channels.map((c) => (
                  <NumberField
                    key={c.id}
                    label={`${c.name} price (blank = normal price)`}
                    value={v.channelPrices[c.id] ?? null}
                    onChange={(n) => setVariant(i, { channelPrices: { ...v.channelPrices, [c.id]: n } })}
                  />
                ))
              : null}
          </View>
        ))}
        <Button label="Add variant" variant="secondary" icon={{ ios: 'plus', android: 'add', web: 'add' }} onPress={() => set({ variants: [...d.variants, blankVariant()] })} />
      </Card>

      {d.isBundle ? (
        <Card title="What’s in the bundle">
          {d.bundle.map((b, i) => (
            <View key={b.variantId} style={styles.lineRow}>
              <Text style={[s.body, s.flex]} numberOfLines={2}>
                {otherVariants.find((o) => o.id === b.variantId)?.label ?? 'Item'}
              </Text>
              <View style={styles.qty}>
                <NumberField label="Qty" value={b.quantity} integer onChange={(n) => set({ bundle: d.bundle.map((x, k) => (k === i ? { ...x, quantity: n ?? 1 } : x)) })} />
              </View>
              <Pressable onPress={() => set({ bundle: d.bundle.filter((_, k) => k !== i) })} accessibilityRole="button" accessibilityLabel="Remove" hitSlop={8}>
                <Icon name={{ ios: 'trash', android: 'delete', web: 'delete' }} color={C.danger} size={16} />
              </Pressable>
            </View>
          ))}
          <PickField
            label="Add an item"
            value={null}
            options={otherVariants.filter((o) => !d.bundle.some((b) => b.variantId === o.id))}
            onChange={(variantId) => variantId && set({ bundle: [...d.bundle, { variantId, quantity: 1 }] })}
            placeholder="Choose a product…"
          />
        </Card>
      ) : null}

      {d.stockMode === 'made_to_order' && !d.isBundle ? (
        <Card title="Raw materials (per product made)">
          {catalog.materials.length === 0 ? <Text style={s.muted}>Add materials on the Stock page (Materials) first, e.g. wax, wicks, jars.</Text> : null}
          {d.materials.map((m, i) => {
            const mat = catalog.materials.find((x) => x.id === m.materialId);
            return (
              <View key={m.materialId} style={styles.lineRow}>
                <Text style={[s.body, s.flex]}>{mat ? `${mat.name} (${mat.unit})` : 'Material'}</Text>
                <View style={styles.qty}>
                  <NumberField label="Uses" value={m.quantity} onChange={(n) => set({ materials: d.materials.map((x, k) => (k === i ? { ...x, quantity: n ?? 0 } : x)) })} />
                </View>
                <Pressable onPress={() => set({ materials: d.materials.filter((_, k) => k !== i) })} accessibilityRole="button" accessibilityLabel="Remove" hitSlop={8}>
                  <Icon name={{ ios: 'trash', android: 'delete', web: 'delete' }} color={C.danger} size={16} />
                </Pressable>
              </View>
            );
          })}
          {catalog.materials.length ? (
            <PickField
              label="Add a material"
              value={null}
              options={catalog.materials.filter((m) => !m.archived && !d.materials.some((x) => x.materialId === m.id)).map((m) => ({ id: m.id, label: m.name, detail: `${m.quantity} ${m.unit} in stock` }))}
              onChange={(materialId) => materialId && set({ materials: [...d.materials, { materialId, quantity: 1 }] })}
              placeholder="Choose a material…"
            />
          ) : null}
        </Card>
      ) : null}

      {productId ? <ChannelsCard productId={productId} variantIds={d.variants.map((v) => v.id).filter(Boolean) as string[]} /> : null}

      {error ? <Text style={s.danger}>{error}</Text> : null}
      <Button label={busy ? 'Saving…' : productId ? 'Save product' : 'Add product'} onPress={save} disabled={busy || uploading} />
      {productId ? (
        <Button
          label={d.status === 'archived' ? 'Restore product' : 'Archive product'}
          variant="secondary"
          onPress={async () => {
            const e = await archiveProduct(productId, d.status !== 'archived');
            if (e) setError(e);
            else goBack('/ecommerce/products' as never);
          }}
        />
      ) : null}

      <BarcodeScanner
        visible={scanFor !== null}
        title="Scan the barcode"
        onScan={(code) => {
          if (scanFor === 'product') set({ barcode: code, barcodeGenerated: false });
          else if (typeof scanFor === 'number') setVariant(scanFor, { barcode: code });
        }}
        onClose={() => setScanFor(null)}
      />
    </OwnerScreen>
  );
}

function Photo({ path, onRemove }: { path: string; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    productPhotoUrl(path).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [path]);
  return (
    <View style={styles.photo}>
      {url ? <Image source={{ uri: url }} style={styles.photoImage} contentFit="cover" accessibilityIgnoresInvertColors /> : <ActivityIndicator color={C.accent} />}
      <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel="Remove photo" hitSlop={8} style={styles.remove}>
        <Icon name={{ ios: 'xmark', android: 'close', web: 'close' }} color={C.onAccent} size={11} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  hint: { color: C.textSecondary, fontSize: 12, lineHeight: 17 },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  photo: { width: 76, height: 76, borderRadius: Radius.medium, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  photoImage: { width: 76, height: 76 },
  addPhoto: { width: 76, height: 76, borderRadius: Radius.medium, borderWidth: 1.5, borderStyle: 'dashed', borderColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  remove: { position: 'absolute', top: 4, right: 4, width: 20, height: 20, borderRadius: 10, backgroundColor: C.textSecondary, alignItems: 'center', justifyContent: 'center' },
  profit: { gap: 4, padding: Spacing.three - 4, borderRadius: Radius.medium, backgroundColor: C.accentSoft },
  variant: { gap: Spacing.two, paddingVertical: Spacing.two },
  two: { flexDirection: 'row', gap: Spacing.two },
  lineRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  qty: { width: 90 },
});

/** Listing manager: publish this product to (or update it on) each connected store. */
function ChannelsCard({ productId, variantIds }: { productId: string; variantIds: string[] }) {
  const ec = useEcommerce();
  const listed = useChannelProducts();
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const connected = ec.channels.filter((c) => c.kind === 'shopify' && c.status === 'connected');
  if (connected.length === 0) return null;
  return (
    <Card title="Sell on your channels">
      {connected.map((c) => {
        const on = variantIds.some((v) => channelsForVariant(listed, v).includes(c.id));
        return (
          <View key={c.id} style={s.row}>
            <View style={s.flex}>
              <Text style={s.title}>{c.name}</Text>
              <Text style={s.small}>{on ? 'Listed. Updating sends the name, prices and options again; stock is kept in sync.' : 'Not listed yet.'}</Text>
            </View>
            <Pressable
              disabled={busy !== null}
              onPress={async () => {
                setBusy(c.id);
                setNote(null);
                const e = await publishToChannel(c.id, productId);
                setBusy(null);
                setNote(e ? { text: e, error: true } : { text: on ? `Updated on ${c.name}.` : `Published to ${c.name}.` });
              }}
              accessibilityRole="button"
              hitSlop={6}>
              <Text style={styles.link}>{busy === c.id ? 'Sending…' : on ? 'Update' : 'Publish'}</Text>
            </Pressable>
          </View>
        );
      })}
      {note ? <Text style={note.error ? s.danger : s.muted}>{note.text}</Text> : null}
    </Card>
  );
}
