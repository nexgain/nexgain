// NexGain Real Estate: More (everything that isn't in the tab bar).
//   Solo:   Schedule, Transactions, GST, Real estate settings, Integrations,
//           Business profile, Accountant export. No payroll, super, STP,
//           agents, employees or contractors.
//   Agency: also Leads, Money, Rentals, Payroll, Employees, Contractors,
//           Contractor invoices, Super, Leave & pay rates and the staff invite code.
// Log out, then Delete Account, at the bottom (the same as every system).
import { type Href } from 'expo-router';
import { View } from 'react-native';

import { DeleteAccountButton } from '@/components/account/delete-account';
import { InviteCodeCard } from '@/components/owner/employee-ui';
import { ActionRow, Card, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { useBusiness } from '@/data/business';
import { useContractorInvoices } from '@/data/contractor-invoices';
import { useContractorAlerts } from '@/data/contractors';
import { ownerNotifications, useNotifications } from '@/data/notifications';
import { businessUsesGst, businessUsesSuper } from '@/data/super-rules';
import { logOut } from '@/lib/auth';
import { router } from '@/lib/nav';

import { useIsAgency } from '../data/realestate';
import { OwnerLegalCard } from '@/components/legal/legal-link';
import { router as expoRouter } from 'expo-router';
import { useUnreadMessages } from '@/data/messages';
import { myMessagesHref } from '@/lib/messages-nav';

const icon = (ios: string, material: string) => ({ ios, android: material, web: material }) as never;

export function RealEstateMoreScreen() {
  const agency = useIsAgency();
  const business = useBusiness();
  const unread = ownerNotifications(useNotifications()).filter((n) => !n.read).length;
  const unreadMessages = useUnreadMessages();
  const toReview = useContractorInvoices().filter((i) => i.status === 'sent').length;
  const contractorAlerts = useContractorAlerts();
  const usesGst = businessUsesGst(business);
  const usesSuper = businessUsesSuper(business);
  const go = (href: string) => () => router.navigate(href as Href);

  return (
    <OwnerScreen>
      <PageHeader title="More" />
      {agency ? <InviteCodeCard /> : null}
      <Card>
        <View>
          <ActionRow icon={icon('bell.fill', 'notifications')} label={unread > 0 ? `Notifications (${unread} new)` : 'Notifications'} onPress={() => router.navigate({ pathname: '/alerts', params: { from: 'menu' } } as Href)} />
          <ActionRow icon={icon('envelope.fill', 'mail')} label={unreadMessages > 0 ? `Messages (${unreadMessages} unread)` : 'Messages'} onPress={() => expoRouter.push(myMessagesHref())} showDivider />
          {/* Agency owners have no schedule: each agent has their own (read-only on their profile). */}
          {!agency ? <ActionRow icon={icon('calendar', 'calendar_month')} label="Schedule" onPress={go('/realestate/schedule')} showDivider /> : null}
          {agency ? <ActionRow icon={icon('person.crop.circle.badge.plus', 'person_add')} label="Leads" onPress={go('/realestate/leads')} showDivider /> : null}
          {agency ? <ActionRow icon={icon('key.fill', 'key')} label="Rentals" onPress={go('/realestate/rentals')} showDivider /> : null}
          {agency ? <ActionRow icon={icon('chart.pie.fill', 'account_balance_wallet')} label="Money" onPress={go('/realestate/money')} showDivider /> : null}
          <ActionRow icon={icon('lightbulb.fill', 'lightbulb')} label="AI Insights" onPress={go('/realestate/insights')} showDivider />
          <ActionRow icon={OwnerIcons.card} label="Transactions" onPress={go('/transactions')} showDivider />
          {usesGst ? <ActionRow icon={OwnerIcons.receipt} label="GST" onPress={go('/gst')} showDivider /> : null}
        </View>
      </Card>
      {agency ? (
        <Card>
          <View>
            <ActionRow icon={OwnerIcons.money} label="Payroll & Super" onPress={go('/realestate/payroll-super')} />
            <ActionRow icon={icon('person.2.fill', 'group')} label="Employees" onPress={go('/employees')} showDivider />
            <ActionRow
              icon={icon('person.text.rectangle.fill', 'badge')}
              label={contractorAlerts > 0 ? `Contractors (${contractorAlerts} licence or insurance alert${contractorAlerts === 1 ? '' : 's'})` : 'Contractors'}
              onPress={go('/contractors')}
              showDivider
            />
            <ActionRow
              icon={icon('doc.plaintext.fill', 'request_quote')}
              label={toReview > 0 ? `Contractor Invoices (${toReview} to review)` : 'Contractor Invoices'}
              onPress={go('/contractor-invoices')}
              showDivider
            />
            {usesSuper ? <ActionRow icon={icon('banknote.fill', 'savings')} label="Super" onPress={go('/super')} showDivider /> : null}
            <ActionRow icon={OwnerIcons.calendar} label="Leave & Pay Rates" onPress={go('/leave-settings')} showDivider />
          </View>
        </Card>
      ) : null}
      <Card>
        <View>
          <ActionRow icon={icon('slider.horizontal.3', 'tune')} label="Real estate settings" onPress={go('/realestate/settings')} />
          <ActionRow icon={icon('puzzlepiece.extension.fill', 'extension')} label="Integrations" onPress={go('/integrations')} showDivider />
          <ActionRow icon={icon('building.2.fill', 'store')} label="Business Profile" onPress={go('/business-profile')} showDivider />
          <ActionRow icon={icon('square.and.arrow.up', 'ios_share')} label="Accountant export" onPress={go('/accountant-export')} showDivider />
        </View>
      </Card>
      {/* Terms of Service, Worker Terms, Privacy Policy (src/constants/legal). */}
      <OwnerLegalCard />
      <Card>
        <ActionRow
          icon={icon('rectangle.portrait.and.arrow.right', 'logout')}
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
