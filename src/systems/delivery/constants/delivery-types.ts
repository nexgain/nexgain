// NexGain Delivery & Logistics (System 7): the kinds of delivery business an
// owner can pick at sign-up. The one place to change them.
import type { SymbolViewProps } from 'expo-symbols';

type IconName = SymbolViewProps['name'];

/** Saved as businesses.industry_category for every delivery business. */
export const DELIVERY_CATEGORY = 'Delivery & Logistics';

export type DeliveryType = {
  id: string;
  name: string;
  icon: IconName;
  /** A short line under the name. */
  hint: string;
  /** "Other – enter my own": they type the name. */
  other?: boolean;
};

const icon = (ios: string, android: string): IconName => ({ ios, android, web: android }) as IconName;

export const DELIVERY_TYPES: DeliveryType[] = [
  { id: 'parcel', name: 'Parcel delivery (last mile)', icon: icon('shippingbox.fill', 'package_2'), hint: 'Daily runs for a parcel network or online stores' },
  { id: 'courier', name: 'Courier (same day)', icon: icon('bolt.car.fill', 'local_shipping'), hint: 'On-demand and same-day jobs' },
  { id: 'freight', name: 'Freight & trucking', icon: icon('truck.box.fill', 'local_shipping'), hint: 'Pallets, bulk freight and B2B runs' },
  { id: 'furniture', name: 'Furniture & bulky goods', icon: icon('sofa.fill', 'chair'), hint: 'Two-person deliveries for stores' },
  { id: 'grocery', name: 'Food & grocery delivery', icon: icon('cart.fill', 'local_grocery_store'), hint: 'Supermarket, meal-kit and wholesale runs' },
  { id: 'other', name: 'Other – enter my own', icon: icon('ellipsis.circle.fill', 'more_horiz'), hint: '', other: true },
];

export function findDeliveryType(id: string | null | undefined) {
  return DELIVERY_TYPES.find((t) => t.id === id) ?? null;
}

/** Suggested job titles for drivers and depot staff. */
export const DELIVERY_ROLES = ['Delivery Driver', 'Courier', 'Offsider', 'Dispatcher', 'Depot Hand'];
