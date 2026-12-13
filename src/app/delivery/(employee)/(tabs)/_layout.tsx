import { Tabs } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import type { ColorValue } from 'react-native';

import { EmployeeColors as C } from '@/constants/employee-theme';
import { useCurrentEmployee } from '@/data/current-employee';
import { isContractor } from '@/data/employees';
import { useIsDesktop } from '@/hooks/use-desktop';
import { useDeliverySync } from '@/systems/delivery/data/delivery';

function TabIcon({ name, color, size }: { name: SymbolViewProps['name']; color: ColorValue; size: number }) {
  return <SymbolView name={name} tintColor={color} size={size} />;
}

// NexGain Delivery & Logistics drivers: Today, Scan, Fuel & tolls, Payslips
// (employees) or Invoices (subcontractors), Profile. Notifications open from
// the bell on Today.
export default function DeliveryDriverTabsLayout() {
  // Their own shifts, parcels, fuel, tolls and pay agreement (the database only returns theirs).
  useDeliverySync();
  const contractor = isContractor(useCurrentEmployee());
  const desktop = useIsDesktop();
  const hidden = { href: null } as const;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: C.primary,
        tabBarInactiveTintColor: C.textSecondary,
        tabBarStyle: desktop ? { display: 'none' } : { backgroundColor: C.card, borderTopColor: C.border },
      }}>
      <Tabs.Screen name="home" options={{ title: 'Today', tabBarIcon: (p) => <TabIcon name={{ ios: 'sun.max.fill', android: 'today', web: 'today' }} {...p} /> }} />
      <Tabs.Screen name="scan" options={{ title: 'Scan', tabBarIcon: (p) => <TabIcon name={{ ios: 'barcode.viewfinder', android: 'barcode_scanner', web: 'barcode_scanner' }} {...p} /> }} />
      <Tabs.Screen name="fuel-tolls" options={{ title: 'Fuel & tolls', tabBarIcon: (p) => <TabIcon name={{ ios: 'fuelpump.fill', android: 'local_gas_station', web: 'local_gas_station' }} {...p} /> }} />
      <Tabs.Screen name="payslips" options={{ title: 'Payslips', href: contractor ? null : undefined, tabBarIcon: (p) => <TabIcon name={{ ios: 'doc.text.fill', android: 'receipt_long', web: 'receipt_long' }} {...p} /> }} />
      <Tabs.Screen name="my-invoices" options={{ title: 'Invoices', href: contractor ? undefined : null, tabBarIcon: (p) => <TabIcon name={{ ios: 'doc.plaintext.fill', android: 'request_quote', web: 'request_quote' }} {...p} /> }} />
      <Tabs.Screen name="me" options={{ title: 'Profile', tabBarIcon: (p) => <TabIcon name={{ ios: 'person.crop.circle.fill', android: 'account_circle', web: 'account_circle' }} {...p} /> }} />
      {/* Still reachable (the bell, links from shared pages), just not in the tab bar. */}
      <Tabs.Screen name="paid" options={{ title: 'Paid', ...hidden }} />
      <Tabs.Screen name="notifications" options={{ title: 'Notifications', ...hidden }} />
      <Tabs.Screen name="my-roster" options={{ title: 'Roster', ...hidden }} />
      <Tabs.Screen name="more" options={{ title: 'More', ...hidden }} />
    </Tabs>
  );
}
