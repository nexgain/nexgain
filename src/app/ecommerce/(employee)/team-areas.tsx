// NexGain E-commerce: team areas (reviews, content, best sellers, discount codes, deliveries), each only if allowed.
import { useLocalSearchParams } from 'expo-router';

import { StaffAreaScreen } from '@/systems/ecommerce/screens/staff-screens';

export default function Screen() {
  const { area } = useLocalSearchParams<{ area?: string }>();
  return <StaffAreaScreen area={area ?? 'reviews'} />;
}
