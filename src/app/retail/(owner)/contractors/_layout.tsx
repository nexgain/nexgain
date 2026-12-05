import { Stack } from 'expo-router';

import { Colors } from '@/constants/theme';

// Contractors list -> a contractor's profile. Opened from the More tab.
// (Their roster, status and pay settings stay at /employee/[id], shared with the Roster.)
export default function ContractorsLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: Colors.background },
      }}
    />
  );
}
