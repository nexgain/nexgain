// NexGain Entertainment & Leisure: venue wording for the shared money screens.
//
// Leisure venues use the same money-in engine as NexGain Hospitality (the
// saved category values must stay the same, so card payouts, deposits and
// invoice payments keep matching). Only what the owner SEES changes: e.g. the
// saved "Catering & functions" is shown as "Parties & functions".
import { useBusiness } from '@/data/business';
import { systemOf } from '@/data/systems';

const LEISURE_LABELS: Record<string, string> = {
  'Card / till sales': 'Card machine / POS sales',
  'Catering & functions': 'Parties & functions',
  'Delivery apps': 'Online sales',
};

/** How a saved category is shown to a leisure venue's owner. */
export function leisureCategoryLabel(category: string) {
  return LEISURE_LABELS[category] ?? category;
}

/** The label function for the signed-in business: venue wording for leisure, unchanged for everyone else. */
export function useCategoryLabel(): (category: string) => string {
  const leisure = systemOf(useBusiness()) === 'leisure';
  return leisure ? leisureCategoryLabel : (category) => category;
}
