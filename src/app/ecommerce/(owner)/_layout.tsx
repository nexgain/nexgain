import { Redirect, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { Colors } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { useCurrentEmployee } from '@/data/current-employee';
import { useTillSalesSync } from '@/data/sales-connections';
import { homeFor, systemOf } from '@/data/systems';
import { EcommerceDesktopShell } from '@/systems/ecommerce/components/ec-desktop-shell';
import { useEcStockSync } from '@/systems/ecommerce/data/catalog';
import { useEcommerceSync } from '@/systems/ecommerce/data/ecommerce';
import { usePurchasingSync } from '@/systems/ecommerce/data/purchasing';

// E-commerce owner section: the tab bar ((tabs)/_layout.tsx) with every other
// owner page opening on top of it.
export const unstable_settings = {
  anchor: '(tabs)',
};

export default function EcommerceOwnerLayout() {
  const business = useBusiness();
  const me = useCurrentEmployee();
  // Settings from sign-up (staff, contractors, selling in person) and the sales channels.
  useEcommerceSync();
  // Products, stock (live), materials, packaging, batches; suppliers and purchase orders.
  useEcStockSync();
  usePurchasingSync();
  // Card machine sales at markets (Square / Stripe / Tyro, when connected) for Transactions.
  useTillSalesSync();

  // Only e-commerce owners belong here: anyone else goes to their own home page.
  if (me) return <Redirect href={homeFor('employee', business)} />;
  if (business && systemOf(business) !== 'ecommerce') return <Redirect href={homeFor('owner', business)} />;

  return (
    <>
      <StatusBar style="dark" />
      {/* On a computer (web, wide window): a menu down the left side. Phones: the tab bar. */}
      <EcommerceDesktopShell>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: Colors.background },
          }}>
          <Stack.Screen name="(tabs)" />
        </Stack>
      </EcommerceDesktopShell>
    </>
  );
}
