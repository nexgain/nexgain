// The "My Leave" card on the employee's Home tab and My Profile (all five
// systems). Opens the My Leave page. Hidden for contractors.
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Card, Icon } from '@/components/employee/ui';
import { EmployeeColors as C } from '@/constants/employee-theme';
import { Spacing } from '@/constants/theme';
import { useCurrentEmployee } from '@/data/current-employee';
import { balanceOf, daysText, hoursText, leaveKindOf } from '@/data/leave/rules';
import { useLeaveLedger } from '@/data/leave/store';
import { router } from '@/lib/nav';
import { systemLink } from '@/components/leave/links';

export function MyLeaveCard() {
  const me = useCurrentEmployee();
  const ledger = useLeaveLedger();
  if (!me) return null;
  const kind = leaveKindOf(me);
  if (kind === 'none') return null;
  const annual = balanceOf(ledger, me.id, 'annual');
  const sick = balanceOf(ledger, me.id, 'sick');
  return (
    <Pressable
      onPress={() => router.push(systemLink('/my-leave') as never)}
      accessibilityRole="button"
      accessibilityLabel={kind === 'casual' ? 'My Leave: your hours worked' : `My Leave: annual leave ${hoursText(annual)}, sick and carer's leave ${hoursText(sick)}`}
      style={({ pressed }) => pressed && styles.pressed}>
      <Card style={styles.card}>
        <View style={styles.flex}>
          <Text style={styles.title}>My Leave</Text>
          <Text style={styles.sub}>
            {kind === 'casual' ? 'Your hours worked, including weekends and public holidays' : `Annual ${hoursText(annual)} (${daysText(annual)}) · Sick ${hoursText(sick)}`}
          </Text>
        </View>
        <Icon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} color={C.textSecondary} size={16} />
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  flex: { flex: 1, gap: 2 },
  card: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, padding: Spacing.three },
  title: { color: C.text, fontSize: 17, fontWeight: '700' },
  sub: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
});
