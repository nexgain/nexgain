import { Redirect, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { Colors } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { useCurrentEmployee } from '@/data/current-employee';
import { useTillSalesSync } from '@/data/sales-connections';
import { homeFor, systemOf } from '@/data/systems';
import { RealEstateDesktopShell } from '@/systems/realestate/components/re-desktop-shell';
import { useRealEstateSync } from '@/systems/realestate/data/realestate';

// Real estate owner section: the tab bar ((tabs)/_layout.tsx) with every other
// owner page opening on top of it.
export const unstable_settings = {
  anchor: '(tabs)',
};

export default function RealEstateOwnerLayout() {
  const business = useBusiness();
  const me = useCurrentEmployee();
  // Listings, leads, schedule, rentals, agents and commission.
  useRealEstateSync();
  // Tyro EFTPOS sales (when connected) for Transactions.
  useTillSalesSync();

  // Only real estate owners belong here: anyone else goes to their own home page.
  if (me) return <Redirect href={homeFor('employee', business)} />;
  if (business && systemOf(business) !== 'realestate') return <Redirect href={homeFor('owner', business)} />;

  return (
    <>
      <StatusBar style="dark" />
      {/* On a computer (web, wide window): a menu down the left side. Phones: the tab bar. */}
      <RealEstateDesktopShell>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: Colors.background },
          }}>
          <Stack.Screen name="(tabs)" />
        </Stack>
      </RealEstateDesktopShell>
    </>
  );
}
