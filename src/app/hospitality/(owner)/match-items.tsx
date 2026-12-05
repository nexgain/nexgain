import { MatchItems } from '@/components/owner/match-items';
import { goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { useMenuItems } from '@/systems/hospitality/data/menu';

// Integrations › Match these items (NexGain Hospitality): items from the till or
// online orders that aren't matched to the menu yet. Match each one once.
export default function MatchItemsScreen() {
  const choices = useMenuItems().map((m) => ({ id: m.id, label: m.name, sub: `$${m.price.toFixed(2)}${m.active ? '' : ' · hidden'}` }));
  return (
    <OwnerScreen>
      <PageHeader onBack={() => goBack('/hospitality/integrations')} title="Match these items" subtitle="So every sale counts towards the right menu item." />
      <MatchItems choices={choices} kind="menu" />
    </OwnerScreen>
  );
}
