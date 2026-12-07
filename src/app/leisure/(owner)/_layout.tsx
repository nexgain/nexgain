import { Redirect, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { Colors } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { useCurrentEmployee } from '@/data/current-employee';
import { useTillSalesSync } from '@/data/sales-connections';
import { homeFor, systemOf } from '@/data/systems';
import { useHospitalitySync } from '@/systems/hospitality/data/menu';
import { LeisureDesktopShell } from '@/systems/leisure/components/owner/leisure-desktop-shell';

// Leisure owner section: the tab bar ((tabs)/_layout.tsx) with every other
// owner page opening on top of it.
export const unstable_settings = {
  anchor: '(tabs)',
};

export default function LeisureOwnerLayout() {
  const business = useBusiness();
  const me = useCurrentEmployee();
  // The venue's sales types and sales (the same engine as NexGain Hospitality).
  useHospitalitySync();
  // Sales from a connected Square / Stripe account.
  useTillSalesSync();

  // Only leisure owners belong here: anyone else goes to their own home page.
  if (me) return <Redirect href={homeFor('employee', business)} />;
  if (business && systemOf(business) !== 'leisure') return <Redirect href={homeFor('owner', business)} />;

  return (
    <>
      <StatusBar style="dark" />
      {/* On a computer (web, wide window): a menu down the left side. Phones: the tab bar. */}
      <LeisureDesktopShell>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: Colors.background },
          }}>
          <Stack.Screen name="(tabs)" />
        </Stack>
      </LeisureDesktopShell>
    </>
  );
}
