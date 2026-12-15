import { Tabs } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import type { ColorValue } from 'react-native';

import { Colors } from '@/constants/theme';
import { useIsDesktop } from '@/hooks/use-desktop';

function TabIcon({ name, color, size }: { name: SymbolViewProps['name']; color: ColorValue; size: number }) {
  return <SymbolView name={name} tintColor={color} size={size} />;
}

// The delivery owner's tab bar: Home, Drivers, Calendar, Payroll, AI, More.
// Every other page lives in the stack in ../_layout.tsx and opens on top of these tabs.
export default function DeliveryTabsLayout() {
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
      <Tabs.Screen name="dashboard" options={{ title: 'Home', tabBarIcon: (p) => <TabIcon name={{ ios: 'house.fill', android: 'home', web: 'home' }} {...p} /> }} />
      <Tabs.Screen name="drivers" options={{ title: 'Drivers', tabBarIcon: (p) => <TabIcon name={{ ios: 'person.2.fill', android: 'group', web: 'group' }} {...p} /> }} />
      <Tabs.Screen name="calendar" options={{ title: 'Calendar', tabBarIcon: (p) => <TabIcon name={{ ios: 'calendar', android: 'calendar_month', web: 'calendar_month' }} {...p} /> }} />
      <Tabs.Screen name="payroll" options={{ title: 'Payroll', tabBarIcon: (p) => <TabIcon name={{ ios: 'dollarsign.circle.fill', android: 'payments', web: 'payments' }} {...p} /> }} />
      <Tabs.Screen name="ai" options={{ title: 'AI', tabBarIcon: (p) => <TabIcon name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }} {...p} /> }} />
      <Tabs.Screen name="menu" options={{ title: 'More', tabBarIcon: (p) => <TabIcon name={{ ios: 'ellipsis.circle.fill', android: 'more_horiz', web: 'more_horiz' }} {...p} /> }} />
    </Tabs>
  );
}
