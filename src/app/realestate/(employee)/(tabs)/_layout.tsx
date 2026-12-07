import { Tabs } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import type { ColorValue } from 'react-native';

import { EmployeeColors as C } from '@/constants/employee-theme';
import { useCurrentEmployee } from '@/data/current-employee';
import { isContractor } from '@/data/employees';
import { useIsDesktop } from '@/hooks/use-desktop';
import { useRealEstateSync } from '@/systems/realestate/data/realestate';
import { useMyRecord } from '@/systems/realestate/screens/listing-edit-screen';

function TabIcon({ name, color, size }: { name: SymbolViewProps['name']; color: ColorValue; size: number }) {
  return <SymbolView name={name} tintColor={color} size={size} />;
}

// NexGain Real Estate staff (the agent app): the same bottom-tab layout and
// colours as the other systems. Agents (Group A) and staff (Group B) differ:
//   Agents: Home, Listings, Schedule (appointments), Payslips, Profile
//   Staff:  Home, My Schedule (shifts from the owner), Payslips, Profile
// (earlier note)
// colours as the other systems' staff side, with real estate tabs:
//   Home, Listings, Schedule, Payslips, Profile
//   ABN contractors: Invoices and Paid (their paid invoices) instead of Payslips.
// Notifications open from the bell on Home; the roster isn't used here (agents
// book their own schedule) and Profile replaces More.
export default function RealEstateEmployeeTabsLayout() {
  // Their agent record, listings, schedule and commission (the database only returns their own).
  useRealEstateSync();
  const me = useCurrentEmployee();
  const contractor = isContractor(me);
  // Staff (Group B: salary only, casual, trainee) get My Schedule (shifts) where agents have
  // Listings and their appointment Schedule. Changes straight away if the owner changes their pay type.
  const staff = useMyRecord()?.workerGroup === 'staff';
  // On a computer the side menu (EmployeeDesktopShell) replaces the tab bar.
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
      <Tabs.Screen name="home" options={{ title: 'Home', tabBarIcon: (p) => <TabIcon name={{ ios: 'house.fill', android: 'home', web: 'home' }} {...p} /> }} />
      <Tabs.Screen name="my-shifts" options={{ title: 'My Schedule', href: staff ? undefined : null, tabBarIcon: (p) => <TabIcon name={{ ios: 'calendar.badge.clock', android: 'event_available', web: 'event_available' }} {...p} /> }} />
      <Tabs.Screen name="my-listings" options={{ title: 'Listings', href: staff ? null : undefined, tabBarIcon: (p) => <TabIcon name={{ ios: 'building.2.fill', android: 'apartment', web: 'apartment' }} {...p} /> }} />
      <Tabs.Screen name="my-schedule" options={{ title: 'Schedule', href: staff ? null : undefined, tabBarIcon: (p) => <TabIcon name={{ ios: 'calendar', android: 'calendar_month', web: 'calendar_month' }} {...p} /> }} />
      <Tabs.Screen
        name="payslips"
        options={{ title: 'Payslips', href: contractor ? null : undefined, tabBarIcon: (p) => <TabIcon name={{ ios: 'doc.text.fill', android: 'receipt_long', web: 'receipt_long' }} {...p} /> }}
      />
      <Tabs.Screen
        name="my-invoices"
        options={{ title: 'Invoices', href: contractor ? undefined : null, tabBarIcon: (p) => <TabIcon name={{ ios: 'doc.plaintext.fill', android: 'request_quote', web: 'request_quote' }} {...p} /> }}
      />
      <Tabs.Screen name="paid" options={{ title: 'Paid', href: contractor ? undefined : null, tabBarIcon: (p) => <TabIcon name={{ ios: 'checkmark.seal.fill', android: 'paid', web: 'paid' }} {...p} /> }} />
      <Tabs.Screen name="me" options={{ title: 'Profile', tabBarIcon: (p) => <TabIcon name={{ ios: 'person.crop.circle.fill', android: 'account_circle', web: 'account_circle' }} {...p} /> }} />
      {/* Still reachable (the bell on Home, links from shared pages), just not in the tab bar. */}
      <Tabs.Screen name="notifications" options={{ title: 'Notifications', ...hidden }} />
      <Tabs.Screen name="my-roster" options={{ title: 'Roster', ...hidden }} />
      <Tabs.Screen name="more" options={{ title: 'More', ...hidden }} />
    </Tabs>
  );
}
