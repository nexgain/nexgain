import { Image } from 'expo-image';
import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  ActionRow,
  Card,
  DesktopColumns,
  Icon,
  OwnerIcons,
  OwnerScreen,
  PageHeader,
  ResponsiveRow,
  StatCard,
  StatGrid,
} from '@/systems/bookings/components/owner/ui';
import { AiInsightsList } from '@/systems/bookings/components/owner/ai-ui';
import { NotificationsSection } from '@/systems/bookings/components/owner/notifications-section';
import { TodayBookings } from '@/systems/bookings/components/owner/today-bookings';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { transactionItems, useBankAccounts, useBankTransactions } from '@/data/bank';
import { ownerFirstName, useBusiness } from '@/data/business';
import { useContractorInvoices } from '@/data/contractor-invoices';
import { useEmployees } from '@/data/employees';
import {
  expenseEntries,
  financeRanges,
  inRange,
  percentChange,
  revenueEntries,
  sumEntries,
  useExpenses,
} from '@/data/finance';
import { useDocs } from '@/data/invoices';
import { usePayslipRecords } from '@/data/payroll';
import { bookingRevenueEntries } from '@/systems/bookings/data/booking-stats';
import { titleCase, withArticle } from '@/systems/bookings/constants/booking-business-types';
import { formatPrice, useBookings, useBookingStaff, useBookingWords } from '@/systems/bookings/data/bookings';
import { indexReceipts, receiptStatus, useReceipts } from '@/data/receipts';
import { GstTile } from '@/systems/bookings/components/owner/gst-tile';
import { BookingLinkCard } from '@/systems/bookings/components/owner/booking-link-card';
import { StpBanner } from '@/modules/stp';
import { RentDueCard } from '@/systems/bookings/components/owner/chair-rent';
import { InboxButton } from '@/components/messages/parts';

const NO_INSIGHTS = 'No insights yet — check back once you have more activity data.';

function greetingFor(date: Date) {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function OwnerDashboardScreen() {
  const now = new Date();
  // Filled in by owner sign-up; before that the greeting stays as it was.
  const business = useBusiness();
  const words = useBookingWords();
  const firstName = ownerFirstName(business);

  // This month's money in and out, compared with last month.
  const [thisMonth, lastMonth] = financeRanges(now);
  // Paid invoices plus bookings that have happened.
  const revenue = [...revenueEntries(useDocs()), ...bookingRevenueEntries(useBookings(), useBookingStaff(), now)];
  // (Paid contractor invoices count as "Contractors", not wages.)
  const expenses = expenseEntries(useExpenses(), usePayslipRecords(), useEmployees(), useContractorInvoices());
  const revenueNow = sumEntries(inRange(revenue, thisMonth));
  const expensesNow = sumEntries(inRange(expenses, thisMonth));

  // Expenses over $82.50 this financial year with no receipt (needed to claim the GST).
  const thisFy = financeRanges(now)[2];
  const receiptIndex = indexReceipts(useReceipts());
  const missingReceipts = transactionItems(useBankTransactions(), useBankAccounts(), useExpenses()).filter(
    (i) => i.date >= thisFy.start && i.date < thisFy.end && receiptStatus(i, receiptIndex) === 'missing',
  ).length;

  return (
    <OwnerScreen>
      <PageHeader
        title={firstName ? `${greetingFor(now)}, ${firstName}` : greetingFor(now)}
        subtitle={`${now.toLocaleDateString([], {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })}\n${business?.businessName || "Here's what's happening with your business today."}`}
        right={
          <View style={styles.headerButtons}>
            {/* Messages: the red badge shows unread messages and replies. */}
            <InboxButton />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={business?.logo ? `${business.businessName} logo` : 'Notifications'}
              style={({ pressed }) => [styles.bell, pressed && styles.pressed]}>
              {business?.logo ? (
                <Image source={{ uri: business.logo }} style={styles.logo} contentFit="cover" />
              ) : (
                <Icon name={OwnerIcons.bell} color={C.text} size={18} />
              )}
            </Pressable>
          </View>
        }
      />

      {/* Single Touch Payroll reminders (Australia only). */}
      <StpBanner />

      <BookingLinkCard showSettingsLink />

      {/* Chair renters: rent due, paid / unpaid / overdue (only shown when there are chair renters). */}
      <RentDueCard />

      <StatGrid columns={2}>
        <Pressable
          onPress={() => router.navigate('/bookings/revenue')}
          accessibilityRole="button"
          accessibilityLabel={`Revenue this month ${formatPrice(revenueNow)}. Open revenue.`}
          style={({ pressed }) => pressed && styles.pressed}>
          <StatCard
            icon={OwnerIcons.trendingUp}
            label="Revenue (This Month)"
            value={formatPrice(revenueNow, { whole: true })}
            change={percentChange(revenueNow, sumEntries(inRange(revenue, lastMonth)))}
            changeLabel="vs last month"
          />
        </Pressable>
        <Pressable
          onPress={() => router.navigate('/bookings/expenses' as Href)}
          accessibilityRole="button"
          accessibilityLabel={`Expenses this month ${formatPrice(expensesNow)}. Open expenses.`}
          style={({ pressed }) => pressed && styles.pressed}>
          <StatCard
            icon={OwnerIcons.card}
            label="Expenses (This Month)"
            value={formatPrice(expensesNow, { whole: true })}
            change={percentChange(expensesNow, sumEntries(inRange(expenses, lastMonth)))}
            changeLabel="vs last month"
          />
        </Pressable>
      </StatGrid>

      <GstTile />

      {missingReceipts > 0 && (
        <Pressable
          onPress={() => router.navigate({ pathname: '/bookings/transactions', params: { filter: 'missing', range: 'this-fy' } } as Href)}
          accessibilityRole="button"
          accessibilityLabel={`${missingReceipts} receipts missing this financial year. Open the list.`}
          style={({ pressed }) => [styles.receiptsCard, pressed && styles.pressed]}>
          <View style={styles.receiptsIcon}>
            <Icon name={{ ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' }} color={C.warning} size={18} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.receiptsTitle}>
              {missingReceipts} receipt{missingReceipts === 1 ? '' : 's'} missing
            </Text>
            <Text style={styles.receiptsText}>Expenses over $82.50 this financial year. Add them to claim the GST.</Text>
          </View>
          <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={12} />
        </Pressable>
      )}

      {/* Side by side on a computer; stacked on phones as before. */}
      <DesktopColumns>
        <TodayBookings />
        <NotificationsSection />
      </DesktopColumns>

      <ResponsiveRow weights={[1.6, 1]}>
        <Card title="AI Insights & Recommendations" icon={OwnerIcons.sparkles}>
          <AiInsightsList placement="attention" empty={NO_INSIGHTS} />
        </Card>

        <Card title="Quick Actions">
          <View>
            <ActionRow
              icon={OwnerIcons.plus}
              label={`Add ${withArticle(titleCase(words.booking))}`}
              onPress={() => router.push({ pathname: '/bookings/booking/[id]', params: { id: 'new' } })}
            />
            <ActionRow
              icon={OwnerIcons.calendar}
              label="Create Roster"
              onPress={() => router.navigate('/bookings/roster')}
              showDivider
            />
            <ActionRow
              icon={OwnerIcons.people}
              label="Employees"
              // Typed routes only list '/bookings/employees/index' for a folder index screen.
              onPress={() => router.navigate('/bookings/employees' as Href)}
              showDivider
            />
            <ActionRow
              icon={OwnerIcons.money}
              label="Run Payroll"
              onPress={() => router.navigate('/bookings/payroll')}
              showDivider
            />
            <ActionRow
              icon={OwnerIcons.chart}
              label="View Reports"
              onPress={() => router.navigate('/bookings/analytics')}
              showDivider
            />
            <ActionRow
              icon={OwnerIcons.sparkles}
              label="Ask AI Assistant"
              onPress={() => router.navigate('/bookings/ai-assistant')}
              showDivider
            />
          </View>
        </Card>
      </ResponsiveRow>

      <Card title="Other Insights" icon={OwnerIcons.lightbulb}>
        <AiInsightsList placement="other" empty={NO_INSIGHTS} emptyIcon={OwnerIcons.lightbulb} />
      </Card>
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  headerButtons: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: {
    flex: 1,
  },
  receiptsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 4,
    padding: Spacing.three,
    borderRadius: Radius.large - 4,
    backgroundColor: 'rgba(245, 158, 11, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  receiptsIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
  },
  receiptsTitle: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
  },
  receiptsText: {
    color: C.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  bell: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
  },
  pressed: {
    opacity: 0.7,
  },
  logo: {
    width: '100%',
    height: '100%',
    borderRadius: 21,
  },
});
