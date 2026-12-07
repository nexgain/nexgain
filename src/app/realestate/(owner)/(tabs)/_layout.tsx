import { Tabs } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import type { ColorValue } from 'react-native';

import { Colors } from '@/constants/theme';
import { useIsDesktop } from '@/hooks/use-desktop';
import { useIsAgency } from '@/systems/realestate/data/realestate';

function TabIcon({ name, color, size }: { name: SymbolViewProps['name']; color: ColorValue; size: number }) {
  return <SymbolView name={name} tintColor={color} size={size} />;
}

// The real estate owner's tab bar.
//   Solo ("It's just me"):  Home, Listings, Leads, Money, AI, More
//   Agency (with staff):    Home, Listings, Agents, Payroll (Payroll & Super), AI, More
//                           (Leads, Money, Rentals, Payroll... are under More)
// Every other page lives in the stack in ../_layout.tsx and opens on top of these tabs.
export default function RealEstateTabsLayout() {
  const agency = useIsAgency();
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
        name="listings"
        options={{
          title: 'Listings',
          tabBarIcon: (props) => <TabIcon name={{ ios: 'building.2.fill', android: 'apartment', web: 'apartment' }} {...props} />,
        }}
      />
      <Tabs.Screen
        name="leads"
        options={{
          title: 'Leads',
          href: agency ? null : undefined,
          tabBarIcon: (props) => <TabIcon name={{ ios: 'person.crop.circle.badge.plus', android: 'person_add', web: 'person_add' }} {...props} />,
        }}
      />
      <Tabs.Screen
        name="agents"
        options={{
          title: 'Agents',
          href: agency ? undefined : null,
          tabBarIcon: (props) => <TabIcon name={{ ios: 'person.2.fill', android: 'group', web: 'group' }} {...props} />,
        }}
      />
      <Tabs.Screen
        name="payroll-super"
        options={{
          title: 'Payroll',
          href: agency ? undefined : null,
          tabBarIcon: (props) => <TabIcon name={{ ios: 'dollarsign.circle.fill', android: 'payments', web: 'payments' }} {...props} />,
        }}
      />
      <Tabs.Screen
        name="money"
        options={{
          title: 'Money',
          href: agency ? null : undefined,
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
