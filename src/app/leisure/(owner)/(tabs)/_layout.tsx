import { Tabs } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import type { ColorValue } from 'react-native';

import { Colors } from '@/constants/theme';
import { useIsDesktop } from '@/hooks/use-desktop';

function TabIcon({ name, color, size }: { name: SymbolViewProps['name']; color: ColorValue; size: number }) {
  return <SymbolView name={name} tintColor={color} size={size} />;
}

// The leisure owner's tab bar: Home, Sales, Payroll, Money, AI and More.
// (No bookings, quotes, menu or supplier ordering.) Roster, Employees,
// Contractors, Calendar, GST, Insights, Integrations, Business profile and
// Accountant export are under More. Every other page lives in the stack in
// ../_layout.tsx and opens on top of these tabs.
export default function LeisureTabsLayout() {
  // On a computer the side menu replaces the tab bar.
  const desktop = useIsDesktop();
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: Colors.accent,
        tabBarInactiveTintColor: Colors.textSecondary,
        tabBarStyle: desktop ? { display: 'none' } : { backgroundColor: Colors.surface, borderTopColor: Colors.border },
      }}>
      <Tabs.Screen
        name="dashboard"
        options={{
          title: 'Home',
          tabBarIcon: (props) => <TabIcon name={{ ios: 'house.fill', android: 'home', web: 'home' }} {...props} />,
        }}
      />
      <Tabs.Screen
        name="sales"
        options={{
          title: 'Sales',
          tabBarIcon: (props) => <TabIcon name={{ ios: 'ticket.fill', android: 'point_of_sale', web: 'point_of_sale' }} {...props} />,
        }}
      />
      <Tabs.Screen
        name="payroll"
        options={{
          title: 'Payroll',
          tabBarIcon: (props) => <TabIcon name={{ ios: 'dollarsign.circle.fill', android: 'payments', web: 'payments' }} {...props} />,
        }}
      />
      <Tabs.Screen
        name="finances"
        options={{
          title: 'Money',
          tabBarIcon: (props) => <TabIcon name={{ ios: 'chart.pie.fill', android: 'account_balance_wallet', web: 'account_balance_wallet' }} {...props} />,
        }}
      />
      <Tabs.Screen
        name="ai"
        options={{
          title: 'AI',
          tabBarIcon: (props) => <TabIcon name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }} {...props} />,
        }}
      />
      <Tabs.Screen
        name="menu"
        options={{
          title: 'More',
          tabBarIcon: (props) => <TabIcon name={{ ios: 'ellipsis.circle.fill', android: 'more_horiz', web: 'more_horiz' }} {...props} />,
        }}
      />
    </Tabs>
  );
}
