import { type Href } from 'expo-router';
import { View } from 'react-native';

import { InviteCodeCard } from '@/components/owner/employee-ui';
import { ActionRow, Card, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { useBusiness } from '@/data/business';
import { useContractorInvoices } from '@/data/contractor-invoices';
import { useContractorAlerts } from '@/data/contractors';
import { superStatusOf, useEmployeeSuper } from '@/data/employee-super';
import { useEmployees } from '@/data/employees';
import { ownerNotifications, useNotifications } from '@/data/notifications';
import { businessUsesGst, businessUsesSuper } from '@/data/super-rules';
import { logOut } from '@/lib/auth';
import { router } from '@/lib/nav';
import { DeleteAccountButton } from '@/components/account/delete-account';
import { OwnerLegalCard } from '@/components/legal/legal-link';
import { router as expoRouter } from 'expo-router';
import { useUnreadMessages } from '@/data/messages';
import { myMessagesHref } from '@/lib/messages-nav';

// Entertainment & Leisure: everything that doesn't fit in the tab bar
// (Home, Sales, Payroll, Money, AI). No bookings, quotes, menu or supplier ordering.
export default function LeisureMoreScreen() {
  const unread = ownerNotifications(useNotifications()).filter((n) => !n.read).length;
  const unreadMessages = useUnreadMessages();
  const toReview = useContractorInvoices().filter((i) => i.status === 'sent').length;
  // Contractors whose licence or insurance has expired or expires within 30 days.
  const contractorAlerts = useContractorAlerts();
  const business = useBusiness();
  const usesSuper = businessUsesSuper(business);
  const usesGst = businessUsesGst(business);
  const superRecords = useEmployeeSuper();
  const stapledChecks = useEmployees().filter((e) => superStatusOf(e, superRecords.find((r) => r.employeeId === e.id)) === 'Stapled fund check needed').length;

  return (
    <OwnerScreen>
      <PageHeader title="More" />
      <InviteCodeCard />
      <Card>
        <View>
          <ActionRow
            icon={{ ios: 'bell.fill', android: 'notifications', web: 'notifications' }}
            label={unread > 0 ? `Notifications (${unread} new)` : 'Notifications'}
            onPress={() => router.navigate({ pathname: '/alerts', params: { from: 'menu' } } as Href)}
          />
          <ActionRow
            icon={{ ios: 'envelope.fill', android: 'mail', web: 'mail' }}
            label={unreadMessages > 0 ? `Messages (${unreadMessages} unread)` : 'Messages'}
            onPress={() => expoRouter.push(myMessagesHref())}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'calendar.badge.clock', android: 'event_note', web: 'event_note' }}
            label="Roster"
            onPress={() => router.navigate('/leisure/roster' as Href)}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'person.2.fill', android: 'group', web: 'group' }}
            label="Employees"
            onPress={() => router.navigate('/employees' as Href)}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'person.text.rectangle.fill', android: 'badge', web: 'badge' }}
            label={contractorAlerts > 0 ? `Contractors (${contractorAlerts} licence or insurance alert${contractorAlerts === 1 ? '' : 's'})` : 'Contractors'}
            onPress={() => router.navigate('/contractors' as Href)}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'doc.plaintext.fill', android: 'request_quote', web: 'request_quote' }}
            label={toReview > 0 ? `Contractor Invoices (${toReview} to review)` : 'Contractor Invoices'}
            onPress={() => router.navigate('/contractor-invoices')}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'calendar', android: 'calendar_month', web: 'calendar_month' }}
            label="Calendar"
            onPress={() => router.navigate('/leisure/venue-calendar' as Href)}
            showDivider
          />
          {usesGst && <ActionRow icon={OwnerIcons.receipt} label="GST" onPress={() => router.navigate('/gst')} showDivider />}
          {usesSuper && (
            <ActionRow
              icon={{ ios: 'banknote.fill', android: 'savings', web: 'savings' }}
              label={stapledChecks > 0 ? `Super (${stapledChecks} need a stapled fund check)` : 'Super'}
              onPress={() => router.navigate('/super')}
              showDivider
            />
          )}
          <ActionRow
            icon={{ ios: 'lightbulb.fill', android: 'lightbulb', web: 'lightbulb' }}
            label="Insights"
            onPress={() => router.navigate('/leisure/insights' as Href)}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'tag.fill', android: 'sell', web: 'sell' }}
            label="Sales types"
            onPress={() => router.navigate('/leisure/sales-types' as Href)}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'puzzlepiece.extension.fill', android: 'extension', web: 'extension' }}
            label="Integrations"
            onPress={() => router.navigate('/integrations')}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'building.2.fill', android: 'store', web: 'store' }}
            label="Business Profile"
            onPress={() => router.navigate('/business-profile')}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'square.and.arrow.up', android: 'ios_share', web: 'ios_share' }}
            label="Accountant export"
            onPress={() => router.navigate('/accountant-export')}
            showDivider
          />
        </View>
      </Card>
      {/* Terms of Service, Worker Terms, Privacy Policy (src/constants/legal). */}
      <OwnerLegalCard />
      <Card>
        <ActionRow
          icon={{ ios: 'rectangle.portrait.and.arrow.right', android: 'logout', web: 'logout' }}
          label="Log Out"
          onPress={async () => {
            await logOut();
            router.replace('/');
          }}
        />
      </Card>
      {/* Permanently deletes this account (asks twice first). */}
      <DeleteAccountButton audience="owner" />
    </OwnerScreen>
  );
}
