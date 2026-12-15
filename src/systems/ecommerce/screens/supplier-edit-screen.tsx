// NexGain E-commerce: one supplier (/ecommerce/supplier/[id], "new" for a new one).
//   Contact, email (purchase orders are emailed here), country, currency,
//   lead time, minimum order, payment terms, notes, files (price lists,
//   contracts), and the products they sell you with their SKU and price.
import * as DocumentPicker from 'expo-document-picker';
import * as WebBrowser from 'expo-web-browser';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Button, Card, goBack, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { businessStore } from '@/data/business';
import { router } from '@/lib/nav';
import { supabase } from '@/lib/supabase';
import { useProducts, useSuppliers } from '@/systems/retail/data/stock';

import { ecStyles as s } from '../components/ec-ui';
import { NumberField, PickField } from '../components/ec-form';
import {
  CURRENCIES,
  isOpenPo,
  poStatusLabel,
  removeSupplierProduct,
  saveSupplier,
  saveSupplierProduct,
  supplierExtra,
  usePurchasing,
  type SupplierDraft,
} from '../data/purchasing';
import { variantName } from './stock-screen';

export function EcommerceSupplierEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const suppliers = useSuppliers();
  const purchasing = usePurchasing();
  const isNew = !id || id === 'new';
  const existing = isNew ? null : suppliers.find((x) => x.id === id);
  if (!isNew && !existing) {
    return (
      <OwnerScreen>
        <PageHeader title="Supplier" onBack={() => goBack('/ecommerce/suppliers' as never)} />
        <Text style={s.muted}>Loading…</Text>
      </OwnerScreen>
    );
  }
  const draft: SupplierDraft = existing
    ? { ...existing, ...supplierExtra(purchasing, existing.id) }
    : { id: null, name: '', contactName: '', phone: '', email: '', website: '', notes: '', address: '', leadTimeDays: 14, country: '', currency: 'AUD', minOrderQty: null, paymentTerms: '', files: [] };
  return <Form key={`${id}-${purchasing.loaded}`} initial={draft} />;
}

function Form({ initial }: { initial: SupplierDraft }) {
  const purchasing = usePurchasing();
  const products = useProducts();
  const [d, setD] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [line, setLine] = useState<{ variantId: string | null; sku: string; price: number | null; moq: number | null }>({ variantId: null, sku: '', price: null, moq: null });
  const set = (c: Partial<SupplierDraft>) => setD((x) => ({ ...x, ...c }));
  const theirProducts = purchasing.supplierProducts.filter((p) => p.supplierId === d.id);
  const orders = purchasing.orders.filter((o) => o.supplierId === d.id);
  const variantOptions = products.filter((p) => !p.archived).flatMap((p) => p.variants.map((v) => ({ id: v.id, label: variantName(p, v.id), detail: v.sku || p.sku })));
  const nameOf = (variantId: string) => {
    const p = products.find((x) => x.variants.some((v) => v.id === variantId));
    return p ? variantName(p, variantId) : 'Product';
  };

  async function save() {
    setBusy(true);
    setError(null);
    const r = await saveSupplier(d);
    setBusy(false);
    if ('error' in r) return setError(r.error);
    if (!d.id) router.replace({ pathname: '/ecommerce/supplier/[id]', params: { id: r.id } } as never);
    else goBack('/ecommerce/suppliers' as never);
  }

  async function addFile() {
    const biz = businessStore.get()?.id;
    if (!biz) return;
    const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
    if (picked.canceled || !picked.assets?.[0]) return;
    const a = picked.assets[0];
    if ((a.size ?? 0) > 15_000_000) return setError('That file is too big (15 MB at most).');
    const body = await (await fetch(a.uri)).arrayBuffer();
    const path = `${biz}/supplier-files/${Date.now()}-${a.name.replace(/[^\w.\-]+/g, '_').slice(0, 80)}`;
    const { error: e } = await supabase.storage.from('business-files').upload(path, body, { contentType: a.mimeType ?? 'application/octet-stream' });
    if (e) return setError('The file couldn’t be uploaded. Please try again.');
    set({ files: [...d.files, path] });
  }

  async function openFile(path: string) {
    const { data } = await supabase.storage.from('business-files').createSignedUrl(path, 600);
    if (data?.signedUrl) await WebBrowser.openBrowserAsync(data.signedUrl);
  }

  return (
    <OwnerScreen>
      <PageHeader title={d.id ? d.name || 'Supplier' : 'Add supplier'} onBack={() => goBack('/ecommerce/suppliers' as never)} />
      <Card title="Contact">
        <FormField label="Business name">
          <TextField value={d.name} onChangeText={(name) => set({ name })} maxLength={100} accessibilityLabel="Supplier name" />
        </FormField>
        <FormField label="Contact person">
          <TextField value={d.contactName} onChangeText={(contactName) => set({ contactName })} maxLength={100} accessibilityLabel="Contact person" />
        </FormField>
        <FormField label="Email (purchase orders are sent here)">
          <TextField value={d.email} onChangeText={(email) => set({ email })} keyboardType="email-address" autoCapitalize="none" maxLength={200} accessibilityLabel="Email" />
        </FormField>
        <FormField label="Phone / WhatsApp">
          <TextField value={d.phone} onChangeText={(phone) => set({ phone })} keyboardType="phone-pad" maxLength={40} accessibilityLabel="Phone" />
        </FormField>
        <FormField label="Website / store link">
          <TextField value={d.website} onChangeText={(website) => set({ website })} autoCapitalize="none" maxLength={200} accessibilityLabel="Website" />
        </FormField>
        <FormField label="Address">
          <TextField value={d.address} onChangeText={(address) => set({ address })} multiline maxLength={300} accessibilityLabel="Address" />
        </FormField>
        <FormField label="Country">
          <TextField value={d.country} onChangeText={(country) => set({ country })} maxLength={60} placeholder="e.g. China, Australia" accessibilityLabel="Country" />
        </FormField>
      </Card>
      <Card title="Buying terms">
        <PickField label="Their currency" value={d.currency} options={CURRENCIES.map((c) => ({ id: c, label: c }))} onChange={(c) => set({ currency: c ?? 'AUD' })} />
        <NumberField label="Lead time (days from order to arrival)" value={d.leadTimeDays} integer onChange={(n) => set({ leadTimeDays: n ?? 0 })} />
        <NumberField label="Minimum order quantity" value={d.minOrderQty} integer onChange={(minOrderQty) => set({ minOrderQty })} />
        <FormField label="Payment terms">
          <TextField value={d.paymentTerms} onChangeText={(paymentTerms) => set({ paymentTerms })} maxLength={200} placeholder="e.g. 30% deposit, 70% before shipping" accessibilityLabel="Payment terms" />
        </FormField>
        <FormField label="Notes">
          <TextField value={d.notes} onChangeText={(notes) => set({ notes })} multiline maxLength={1000} accessibilityLabel="Notes" />
        </FormField>
      </Card>
      <Card title="Files">
        {d.files.length === 0 ? <Text style={s.muted}>Price lists, contracts, certificates…</Text> : null}
        {d.files.map((f) => (
          <View key={f} style={s.row}>
            <Pressable onPress={() => openFile(f)} style={s.flex} accessibilityRole="link">
              <Text style={styles.link} numberOfLines={1}>
                {f.split('/').pop()?.replace(/^\d+-/, '')}
              </Text>
            </Pressable>
            <Pressable onPress={() => set({ files: d.files.filter((x) => x !== f) })} accessibilityRole="button" accessibilityLabel="Remove file" hitSlop={8}>
              <Icon name={{ ios: 'trash', android: 'delete', web: 'delete' }} color={C.danger} size={16} />
            </Pressable>
          </View>
        ))}
        <Button label="Add file" variant="secondary" onPress={addFile} />
      </Card>
      {error ? <Text style={s.danger}>{error}</Text> : null}
      <Button label={busy ? 'Saving…' : d.id ? 'Save supplier' : 'Add supplier'} onPress={save} disabled={busy} />

      {d.id ? (
        <>
          <Card title="Products they sell you">
            {theirProducts.length === 0 ? <Text style={s.muted}>Add products with their SKU and price so purchase orders fill in by themselves.</Text> : null}
            {theirProducts.map((p, i) => (
              <View key={p.id} style={[styles.item, i > 0 && s.divider]}>
                <View style={s.flex}>
                  <Text style={s.title}>{nameOf(p.variantId)}</Text>
                  <Text style={s.small}>
                    {[p.supplierSku ? `Their SKU ${p.supplierSku}` : null, p.supplierPrice != null ? `${d.currency} ${p.supplierPrice}` : 'No price', p.moq ? `min ${p.moq}` : null].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Pressable onPress={() => removeSupplierProduct(p.id)} accessibilityRole="button" accessibilityLabel="Remove" hitSlop={8}>
                  <Icon name={{ ios: 'trash', android: 'delete', web: 'delete' }} color={C.danger} size={16} />
                </Pressable>
              </View>
            ))}
            <PickField label="Product" value={line.variantId} options={variantOptions} onChange={(variantId) => setLine({ ...line, variantId })} />
            <FormField label="Their SKU">
              <TextField value={line.sku} onChangeText={(sku) => setLine({ ...line, sku })} maxLength={80} accessibilityLabel="Their SKU" />
            </FormField>
            <NumberField label={`Their price (${d.currency})`} value={line.price} onChange={(price) => setLine({ ...line, price })} />
            <NumberField label="Minimum order" value={line.moq} integer onChange={(moq) => setLine({ ...line, moq })} />
            <Button
              label="Save product price"
              variant="secondary"
              onPress={async () => {
                if (!line.variantId) return setError('Choose the product.');
                const e = await saveSupplierProduct({ supplierId: d.id!, variantId: line.variantId, supplierSku: line.sku, supplierPrice: line.price, moq: line.moq });
                if (e) setError(e);
                else setLine({ variantId: null, sku: '', price: null, moq: null });
              }}
            />
          </Card>
          <Card title="Purchase orders">
            {orders.length === 0 ? <Text style={s.muted}>No orders with this supplier yet.</Text> : null}
            {orders.slice(0, 20).map((o, i) => (
              <Pressable key={o.id} onPress={() => router.push({ pathname: '/ecommerce/purchase-order/[id]', params: { id: o.id } } as never)} style={({ pressed }) => [styles.item, i > 0 && s.divider, pressed && s.pressed]} accessibilityRole="button">
                <Text style={[s.title, s.flex]}>{o.number}</Text>
                <Text style={isOpenPo(o.status) ? styles.link : s.muted}>{poStatusLabel(o.status)}</Text>
              </Pressable>
            ))}
            <Button label="New purchase order" onPress={() => router.push({ pathname: '/ecommerce/purchase-order/[id]', params: { id: 'new', supplier: d.id! } } as never)} />
          </Card>
        </>
      ) : null}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two + 2 },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
});
