// NexGain E-commerce: the team member's tabs. Home, then only what they're
// allowed (Packing, Stock, Customer Inbox), Tasks & SOPs, Schedule & hours,
// Pay (payslips, or invoices for contractors) and Profile. Notifications open
// from Home; the owner sets each person's access in More › Team access.
import { Tabs } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import type { ColorValue } from 'react-native';

import { EmployeeColors as C } from '@/constants/employee-theme';
import { useCurrentEmployee } from '@/data/current-employee';
import { isContractor } from '@/data/employees';
import { employeeNotifications, useNotifications } from '@/data/notifications';
import { useIsDesktop } from '@/hooks/use-desktop';
import { useMyPermissions } from '@/systems/ecommerce/data/team';

function TabIcon({ name, color, size }: { name: SymbolViewProps['name']; color: ColorValue; size: number }) {
  return <SymbolView name={name} tintColor={color} size={size} />;
}

export default function EcommerceStaffTabsLayout() {
  const me = useCurrentEmployee();
  const perms = useMyPermissions();
  const contractor = isContractor(me);
  const desktop = useIsDesktop();
  const unread = employeeNotifications(useNotifications(), me?.id ?? null).filter((n) => !n.read).length;
  const show = (allowed: boolean | undefined) => (allowed ? undefined : null);
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: C.primary,
        tabBarInactiveTintColor: C.textSecondary,
        tabBarStyle: desktop ? { display: 'none' } : { backgroundColor: C.card, borderTopColor: C.border },
      }}>
      <Tabs.Screen name="home" options={{ title: 'Home', tabBarBadge: unread > 0 ? unread : undefined, tabBarIcon: (p) => <TabIcon name={{ ios: 'house.fill', android: 'home', web: 'home' }} {...p} /> }} />
      <Tabs.Screen name="packing" options={{ title: 'Packing', href: show(perms?.pack_orders), tabBarIcon: (p) => <TabIcon name={{ ios: 'shippingbox.fill', android: 'inventory_2', web: 'inventory_2' }} {...p} /> }} />
      <Tabs.Screen name="my-stock" options={{ title: 'Stock', href: show(perms?.view_stock), tabBarIcon: (p) => <TabIcon name={{ ios: 'cube.box.fill', android: 'inventory', web: 'inventory' }} {...p} /> }} />
      <Tabs.Screen name="customer-messages" options={{ title: 'Customers', href: show(perms?.reply_customers), tabBarIcon: (p) => <TabIcon name={{ ios: 'bubble.left.and.bubble.right.fill', android: 'forum', web: 'forum' }} {...p} /> }} />
      <Tabs.Screen name="my-tasks" options={{ title: 'Tasks', tabBarIcon: (p) => <TabIcon name={{ ios: 'checklist', android: 'checklist', web: 'checklist' }} {...p} /> }} />
      <Tabs.Screen name="my-roster" options={{ title: 'Schedule', tabBarIcon: (p) => <TabIcon name={{ ios: 'calendar', android: 'calendar_month', web: 'calendar_month' }} {...p} /> }} />
      <Tabs.Screen name="payslips" options={{ title: 'Pay', href: contractor ? null : undefined, tabBarIcon: (p) => <TabIcon name={{ ios: 'doc.text.fill', android: 'receipt_long', web: 'receipt_long' }} {...p} /> }} />
      <Tabs.Screen name="my-invoices" options={{ title: 'Pay', href: contractor ? undefined : null, tabBarIcon: (p) => <TabIcon name={{ ios: 'doc.plaintext.fill', android: 'request_quote', web: 'request_quote' }} {...p} /> }} />
      <Tabs.Screen name="more" options={{ title: 'Profile', tabBarIcon: (p) => <TabIcon name={{ ios: 'person.crop.circle.fill', android: 'account_circle', web: 'account_circle' }} {...p} /> }} />
      {/* Still reachable (Home's bell, links from shared pages), just not in the tab bar. */}
      <Tabs.Screen name="paid" options={{ title: 'Paid', href: null }} />
      <Tabs.Screen name="notifications" options={{ title: 'Notifications', href: null }} />
    </Tabs>
  );
}
