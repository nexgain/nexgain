import { type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Card, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { formatShortDate, formatWeekday } from '@/data/employee-roster';
import { useDocs } from '@/data/invoices';
import { formatMoney } from '@/data/payroll';
import { toDateKey, useShifts } from '@/data/shifts';
import { router } from '@/lib/nav';
import { hospitalityInvoices, invoiceAmounts, isOpen } from '@/systems/hospitality/data/invoice-status';
import { LeisureIcons } from '@/systems/leisure/components/owner/leisure-ui';
import { publicHolidays, schoolHolidays } from '@/systems/leisure/data/holidays';

const WEEKS = 6;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// The Calendar (NexGain Entertainment & Leisure, in More): the next six weeks
// day by day: how many staff are rostered, public and school holidays (your
// busiest days), and party / group invoices that are due. Tap a day to open it
// on the Roster.
export default function LeisureCalendarScreen() {
  const business = useBusiness();
  const shifts = useShifts();
  const invoices = hospitalityInvoices(useDocs()).filter((d) => isOpen(d));
  const today = new Date();
  const start = addDays(today, -((today.getDay() + 6) % 7));
  const australian = !business?.country || business.country === 'AU';
  const year = today.getFullYear();
  const holidays = australian ? [...publicHolidays(year), ...publicHolidays(year + 1), ...schoolHolidays(year - 1), ...schoolHolidays(year), ...schoolHolidays(year + 1)] : [];

  const weeks = Array.from({ length: WEEKS }, (_, w) => Array.from({ length: 7 }, (_, i) => addDays(start, w * 7 + i)));

  return (
    <OwnerScreen>
      <PageHeader title="Calendar" subtitle="Your roster, holidays and party invoices for the next six weeks." onBack={() => goBack('/leisure/menu')} />
      {weeks.map((days) => (
        <Card key={toDateKey(days[0])} title={`${formatShortDate(days[0], false)} – ${formatShortDate(days[6], false)}`} icon={OwnerIcons.calendar}>
          {days.map((d, i) => {
            const key = toDateKey(d);
            const onDay = shifts.filter((s) => s.date === key);
            const staff = new Set(onDay.flatMap((s) => s.employeeIds)).size;
            const hols = holidays.filter((h) => h.start <= key && h.end >= key);
            const due = invoices.filter((inv) => inv.dueDate === key);
            const isToday = key === toDateKey(today);
            return (
              <Pressable
                key={key}
                onPress={() => router.push({ pathname: '/leisure/roster', params: { date: key } } as Href)}
                accessibilityRole="button"
                accessibilityLabel={`${formatWeekday(d)} ${formatShortDate(d)}: ${staff} staff rostered${hols.length ? `, ${hols.map((h) => h.name).join(', ')}` : ''}. Open the roster`}
                style={({ pressed }) => [styles.day, i > 0 && styles.divider, pressed && styles.pressed]}>
                <View style={[styles.date, isToday && styles.dateToday]}>
                  <Text style={[styles.weekday, isToday && styles.todayText]}>{formatWeekday(d).slice(0, 3)}</Text>
                  <Text style={[styles.num, isToday && styles.todayText]}>{d.getDate()}</Text>
                </View>
                <View style={styles.flex}>
                  <Text style={[styles.value, staff === 0 && styles.muted]}>{staff === 0 ? 'No one rostered' : `${staff} staff rostered`}</Text>
                  {hols.map((h) => (
                    <View key={h.name} style={styles.tagRow}>
                      <Icon name={LeisureIcons.holiday} color={h.kind === 'public' ? C.warning : C.accent} size={13} />
                      <Text style={styles.tag}>
                        {h.name}
                        {h.approximate ? ' (about)' : ''}
                      </Text>
                    </View>
                  ))}
                  {due.map((inv) => (
                    <Text key={inv.id} style={styles.muted}>
                      Invoice {inv.number} due · {formatMoney(invoiceAmounts(inv).owing)}
                    </Text>
                  ))}
                </View>
                <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={12} />
              </Pressable>
            );
          })}
        </Card>
      ))}
      {australian && <Text style={styles.muted}>Public holidays are the national ones. School holidays are approximate and differ by state: check your state’s exact dates.</Text>}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  pressed: { opacity: 0.7 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  day: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, paddingVertical: Spacing.two, minHeight: 56 },
  date: { width: 48, alignItems: 'center', paddingVertical: 4, borderRadius: Radius.medium, backgroundColor: C.background },
  dateToday: { backgroundColor: C.accent },
  weekday: { color: C.textSecondary, fontSize: 12, fontWeight: '600' },
  num: { color: C.text, fontSize: 18, fontWeight: '800' },
  todayText: { color: C.onAccent },
  value: { color: C.text, fontSize: 15, fontWeight: '600' },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  tagRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  tag: { color: C.text, fontSize: 13, fontWeight: '600' },
});
