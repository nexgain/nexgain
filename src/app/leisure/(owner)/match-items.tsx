import { MatchItems } from '@/components/owner/match-items';
import { goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { useMenuCategories, useMenuItems } from '@/systems/hospitality/data/menu';

// Integrations › Match these items (NexGain Entertainment & Leisure): things sold
// on the till or Stripe (e.g. "Monthly membership") that aren't matched to one of
// the venue's items yet. Match each one once.
export default function MatchItemsScreen() {
  const types = new Map(useMenuCategories().map((c) => [c.id, c.name]));
  const choices = useMenuItems().map((m) => ({
    id: m.id,
    label: m.name,
    sub: [m.categoryId ? types.get(m.categoryId) : null, `$${m.price.toFixed(2)}`].filter(Boolean).join(' · '),
  }));
  return (
    <OwnerScreen>
      <PageHeader onBack={() => goBack('/leisure/integrations')} title="Match these items" subtitle="So every sale counts towards the right item." />
      <MatchItems choices={choices} kind="menu" />
    </OwnerScreen>
  );
}
