import { Redirect, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { Colors } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { useCurrentEmployee } from '@/data/current-employee';
import { homeFor, systemOf } from '@/data/systems';
import { DeliveryDesktopShell } from '@/systems/delivery/components/dl-desktop-shell';
import { useDeliverySync } from '@/systems/delivery/data/delivery';

// Delivery owner section: the tab bar ((tabs)/_layout.tsx) with every other
// owner page opening on top of it.
export const unstable_settings = {
  anchor: '(tabs)',
};

export default function DeliveryOwnerLayout() {
  const business = useBusiness();
  const me = useCurrentEmployee();
  // Vans, drivers, shifts, parcels, fuel, tolls... kept live.
  useDeliverySync();

  // Only delivery owners belong here: anyone else goes to their own home page.
  if (me) return <Redirect href={homeFor('employee', business)} />;
  if (business && systemOf(business) !== 'delivery') return <Redirect href={homeFor('owner', business)} />;

  return (
    <>
      <StatusBar style="dark" />
      {/* On a computer (web, wide window): a menu down the left side. Phones: the tab bar. */}
      <DeliveryDesktopShell>
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: Colors.background } }}>
          <Stack.Screen name="(tabs)" />
        </Stack>
      </DeliveryDesktopShell>
    </>
  );
}
