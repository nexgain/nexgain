import { type Href } from 'expo-router';
import { router } from '@/lib/nav';
import { View } from 'react-native';

import { InviteCodeCard } from '@/components/owner/employee-ui';
import { ActionRow, Card, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { useBusiness } from '@/data/business';
import { useContractorInvoices } from '@/data/contractor-invoices';
import { useContractorAlerts } from '@/data/contractors';
import { superStatusOf, useEmployeeSuper } from '@/data/employee-super';
import { useEmployees } from '@/data/employees';
import { useJobs } from '@/data/jobs';
import { reminderProblems, useReminders } from '@/data/reminders';
import { ownerNotifications, useNotifications } from '@/data/notifications';
import { businessUsesGst, businessUsesSuper } from '@/data/super-rules';
import { logOut } from '@/lib/auth';
import { DeleteAccountButton } from '@/components/account/delete-account';
import { OwnerLegalCard } from '@/components/legal/legal-link';
import { router as expoRouter } from 'expo-router';
import { useUnreadMessages } from '@/data/messages';
import { myMessagesHref } from '@/lib/messages-nav';

// Owner screens that don't fit in the tab bar.
export default function OwnerMoreScreen() {
  const unread = ownerNotifications(useNotifications()).filter((n) => !n.read).length;
  const unreadMessages = useUnreadMessages();
  const toReview = useContractorInvoices().filter((i) => i.status === 'sent').length;
  // Contractors whose licence or insurance has expired or expires within 30 days.
  const contractorAlerts = useContractorAlerts();
  const cantSend = reminderProblems(useJobs(), useReminders()).length;
  // Super: Australian businesses only.
  const usesSuper = businessUsesSuper(useBusiness());
  const usesGst = businessUsesGst(useBusiness());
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
            // Typed routes only list '/alerts/index' for a folder index screen. Always
            // from=menu, so a "from=dashboard" left from an earlier visit is replaced.
            onPress={() => router.navigate({ pathname: '/alerts', params: { from: 'menu' } } as Href)}
          />
          <ActionRow
            icon={{ ios: 'envelope.fill', android: 'mail', web: 'mail' }}
            label={unreadMessages > 0 ? `Messages (${unreadMessages} unread)` : 'Messages'}
            onPress={() => expoRouter.push(myMessagesHref())}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'person.2.fill', android: 'group', web: 'group' }}
            label="Clients"
            onPress={() => router.navigate('/clients' as Href)}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'briefcase.fill', android: 'work', web: 'work' }}
            label="Jobs"
            onPress={() => router.navigate('/jobs')}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'calendar.badge.clock', android: 'event_note', web: 'event_note' }}
            label="Roster"
            onPress={() => router.navigate('/roster')}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'chart.bar.fill', android: 'bar_chart', web: 'bar_chart' }}
            label="Analytics & Reports"
            onPress={() => router.navigate('/analytics')}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'bell.badge.fill', android: 'notifications_active', web: 'notifications_active' }}
            label={cantSend > 0 ? `Reminders (${cantSend} couldn't send)` : 'Reminders'}
            onPress={() => router.navigate('/reminders')}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'arrow.uturn.backward.circle.fill', android: 'campaign', web: 'campaign' }}
            label="Follow-up reminders"
            onPress={() => router.navigate('/follow-ups' as Href)}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'doc.plaintext.fill', android: 'request_quote', web: 'request_quote' }}
            label={toReview > 0 ? `Contractor Invoices (${toReview} to review)` : 'Contractor Invoices'}
            onPress={() => router.navigate('/contractor-invoices')}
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
          {usesGst && (
            <ActionRow icon={OwnerIcons.receipt} label="GST" onPress={() => router.navigate('/gst')} showDivider />
          )}
          {usesSuper && (
            <ActionRow
              icon={{ ios: 'banknote.fill', android: 'savings', web: 'savings' }}
              label={stapledChecks > 0 ? `Super (${stapledChecks} need a stapled fund check)` : 'Super'}
              onPress={() => router.navigate('/super')}
              showDivider
            />
          )}
          <ActionRow
            icon={{ ios: 'puzzlepiece.extension.fill', android: 'extension', web: 'extension' }}
            label="Integrations"
            onPress={() => router.navigate('/integrations')}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'list.bullet.rectangle.fill', android: 'list_alt', web: 'list_alt' }}
            label="Services"
            onPress={() => router.navigate('/services')}
            showDivider
          />
          <ActionRow
            icon={{ ios: 'building.2.fill', android: 'store', web: 'store' }}
            label="Business Profile"
            onPress={() => router.navigate('/business-profile')}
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
