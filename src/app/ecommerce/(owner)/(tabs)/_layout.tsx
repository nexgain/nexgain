import { Tabs } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import type { ColorValue } from 'react-native';

import { Colors } from '@/constants/theme';
import { useIsDesktop } from '@/hooks/use-desktop';
import { useEcHasStaff } from '@/systems/ecommerce/data/ecommerce';

function TabIcon({ name, color, size }: { name: SymbolViewProps['name']; color: ColorValue; size: number }) {
  return <SymbolView name={name} tintColor={color} size={size} />;
}

// The e-commerce owner's tab bar: Home, Orders, Products, Payroll (only with a team), AI, More.
// Every other page lives in the stack in ../_layout.tsx and opens on top of these tabs.
export default function EcommerceTabsLayout() {
  // On a computer the side menu replaces the tab bar.
  const desktop = useIsDesktop();
  // Payroll is on the bar once they have a team (Settings › "I have staff"); otherwise it's hidden.
  const staff = useEcHasStaff();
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
      <Tabs.Screen name="orders" options={{ title: 'Orders', tabBarIcon: (p) => <TabIcon name={{ ios: 'shippingbox.fill', android: 'local_shipping', web: 'local_shipping' }} {...p} /> }} />
      <Tabs.Screen name="products" options={{ title: 'Products', tabBarIcon: (p) => <TabIcon name={{ ios: 'tag.fill', android: 'sell', web: 'sell' }} {...p} /> }} />
      <Tabs.Screen name="payroll" options={{ title: 'Payroll', href: staff ? undefined : null, tabBarIcon: (p) => <TabIcon name={{ ios: 'dollarsign.circle.fill', android: 'payments', web: 'payments' }} {...p} /> }} />
      <Tabs.Screen name="ai" options={{ title: 'AI', tabBarIcon: (p) => <TabIcon name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }} {...p} /> }} />
      <Tabs.Screen name="menu" options={{ title: 'More', tabBarIcon: (p) => <TabIcon name={{ ios: 'ellipsis.circle.fill', android: 'more_horiz', web: 'more_horiz' }} {...p} /> }} />
    </Tabs>
  );
}
