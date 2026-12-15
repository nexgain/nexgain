// NexGain E-commerce: the new product profit calculator (Products and each
// product's Price & profit). Price, cost, shipping, packaging, payment /
// platform fees and ad cost per sale -> profit per sale, margin, the most you
// can spend on ads per sale, the ROAS you need, and sales to break even.
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';

import { SwitchRow } from '@/components/owner/form';
import { Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { useBusiness } from '@/data/business';
import { formatMoney } from '@/data/payroll';
import { businessUsesGst } from '@/data/super-rules';

import { ecStyles as s } from '../components/ec-ui';
import { Chips, InfoRow, NumberField } from '../components/ec-form';
import { packagingPerOrder, profitCalculator, useCatalog } from '../data/catalog';

/** Usual payment fees (editable; check your own plan). */
const FEE_PRESETS = [
  { id: 'shopify', label: 'Shopify Payments', percent: 1.75, fixed: 0.3 },
  { id: 'stripe', label: 'Stripe', percent: 1.7, fixed: 0.3 },
  { id: 'paypal', label: 'PayPal', percent: 2.6, fixed: 0.3 },
  { id: 'etsy', label: 'Etsy', percent: 9.5, fixed: 0.45 },
  { id: 'amazon', label: 'Amazon', percent: 15, fixed: 0 },
  { id: 'custom', label: 'Custom', percent: 0, fixed: 0 },
] as const;

const n = (t: string | undefined) => (t && Number.isFinite(Number(t)) ? Number(t) : null);

export function EcommerceProfitCalculatorScreen() {
  const params = useLocalSearchParams<{ price?: string; cost?: string }>();
  const usesGst = businessUsesGst(useBusiness());
  const catalog = useCatalog();
  const [price, setPrice] = useState<number | null>(n(params.price));
  const [gstIncluded, setGstIncluded] = useState(true);
  const [cost, setCost] = useState<number | null>(n(params.cost));
  const [shipping, setShipping] = useState<number | null>(null);
  const [packaging, setPackaging] = useState<number | null>(packagingPerOrder(catalog.packaging) || null);
  const [preset, setPreset] = useState<(typeof FEE_PRESETS)[number]['id']>('shopify');
  const [feePercent, setFeePercent] = useState<number | null>(1.75);
  const [feeFixed, setFeeFixed] = useState<number | null>(0.3);
  const [adCost, setAdCost] = useState<number | null>(null);
  const [setup, setSetup] = useState<number | null>(null);

  const r = profitCalculator({
    price: price ?? 0,
    gstIncluded,
    usesGst,
    cost: cost ?? 0,
    shipping: shipping ?? 0,
    packaging: packaging ?? 0,
    feePercent: feePercent ?? 0,
    feeFixed: feeFixed ?? 0,
    adCost: adCost ?? 0,
    setupCost: setup ?? 0,
  });
  const ready = (price ?? 0) > 0;

  return (
    <OwnerScreen>
      <PageHeader title="Profit calculator" subtitle="Will this product make money?" onBack={() => goBack('/ecommerce/products' as never)} />
      <Card title="The product">
        <NumberField label={`Selling price ($${usesGst ? ', incl. GST' : ''})`} value={price} onChange={setPrice} />
        {usesGst ? <SwitchRow label="Price includes GST" value={gstIncluded} onChange={setGstIncluded} /> : null}
        <NumberField label="Product cost (landed, ex GST)" value={cost} onChange={setCost} />
        <NumberField label="Shipping you pay per order (less what the customer pays)" value={shipping} onChange={setShipping} />
        <NumberField label="Packaging per order" value={packaging} onChange={setPackaging} hint="Filled in from your packaging supplies (per order)." />
      </Card>
      <Card title="Fees & ads">
        <Chips
          options={FEE_PRESETS.map((p) => ({ id: p.id, label: p.label }))}
          value={preset}
          onChange={(id) => {
            setPreset(id);
            const p = FEE_PRESETS.find((x) => x.id === id)!;
            if (id !== 'custom') {
              setFeePercent(p.percent);
              setFeeFixed(p.fixed);
            }
          }}
        />
        <Text style={s.small}>Typical fees only. Check your own plan and edit them.</Text>
        <NumberField label="Fee %" value={feePercent} onChange={setFeePercent} />
        <NumberField label="Fixed fee per order ($)" value={feeFixed} onChange={setFeeFixed} />
        <NumberField label="Ad cost per sale ($)" value={adCost} onChange={setAdCost} hint="Ad spend divided by sales. Leave blank if you don’t advertise." />
        <NumberField label="One-off costs to win back ($)" value={setup} onChange={setSetup} hint="Samples, photos, first stock order…" />
      </Card>
      <Card title="Result">
        {!ready ? (
          <Text style={s.muted}>Enter a selling price to see the result.</Text>
        ) : (
          <>
            <InfoRow label="Price (ex GST)" value={formatMoney(r.sell)} />
            <InfoRow label="Fees" value={`-${formatMoney(r.fees)}`} />
            <InfoRow label="All costs" value={`-${formatMoney(r.costs)}`} />
            <InfoRow label="Profit per sale" value={formatMoney(r.profit)} strong tone={r.profit > 0 ? 'good' : 'bad'} />
            <InfoRow label="Margin" value={`${r.margin}%`} tone={r.margin >= 30 ? 'good' : r.margin > 0 ? 'warn' : 'bad'} />
            <InfoRow label="Most you can spend on ads per sale" value={formatMoney(r.breakEvenAdCost)} />
            <InfoRow label="Break-even ROAS (sales ÷ ad spend)" value={r.breakEvenRoas ? `${r.breakEvenRoas}x` : 'Not possible'} />
            {setup ? <InfoRow label="Sales to win back one-off costs" value={r.breakEvenSales ? String(r.breakEvenSales) : 'Never (no profit per sale)'} /> : null}
            <Text style={s.small}>
              {r.profit <= 0
                ? 'This loses money on every sale. Raise the price, lower the cost, or cut shipping and fees.'
                : r.margin < 20
                  ? 'Thin margin: one refund or a pricier ad can wipe out the profit.'
                  : 'Healthy margin.'}
            </Text>
          </>
        )}
      </Card>
    </OwnerScreen>
  );
}
