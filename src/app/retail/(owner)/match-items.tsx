import { MatchItems } from '@/components/owner/match-items';
import { goBack, OwnerScreen, PageHeader } from '@/systems/retail/components/owner/ui';
import { useProducts } from '@/systems/retail/data/stock';

// Integrations › Match these items (NexGain Retail): items from the till or
// online shop that aren't matched to a product size / colour yet. Match each one
// once; new sales of it then take it off your stock.
export default function MatchItemsScreen() {
  const choices = useProducts()
    .filter((p) => !p.archived)
    .flatMap((p) =>
      p.variants.map((v) => ({
        id: v.id,
        label: [p.name, [v.size, v.colour].filter(Boolean).join(' / ')].filter(Boolean).join(' · '),
        sub: [v.sku && `SKU ${v.sku}`, v.barcode && `Barcode ${v.barcode}`].filter(Boolean).join(' · '),
      })),
    );
  return (
    <OwnerScreen>
      <PageHeader onBack={() => goBack('/retail/integrations')} title="Match these items" subtitle="So every sale counts towards the right product and stock." />
      <MatchItems choices={choices} kind="product" />
    </OwnerScreen>
  );
}
