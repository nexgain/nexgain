// NexGain E-commerce: More (everything that isn't in the tab bar).
//   Selling:   Customers, Suppliers & Purchase Orders, Shipping, Marketing, Ads,
//              Customer Inbox, Reviews, Content, Analytics
//   Money:     Profit, Expenses, Transactions, Payouts, Cash Flow, GST (the Money page)
//   Planning:  Calendar, Tasks & SOPs, AI Insights, Notifications
//   Team:      Employees, Contractors, Payroll, Roster, Leave, Messages
//              (no staff: Employees, Payroll, Roster, Leave, Super and the invite
//              code are hidden until staff is switched on in Settings;
//              Contractors show when they use contractors)
//   More ways to sell: Events & Markets, Wholesale, Subscriptions, Documents
//   Integrations, Settings, Business Profile, Accountant export
// Log out, then Delete Account, at the bottom (the same as every system).
import { router as expoRouter, type Href } from 'expo-router';
import { Text, View } from 'react-native';

import { DeleteAccountButton } from '@/components/account/delete-account';
import { OwnerLegalCard } from '@/components/legal/legal-link';
import { InviteCodeCard } from '@/components/owner/employee-ui';
import { ActionRow, Card, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { useBusiness } from '@/data/business';
import { useContractorInvoices } from '@/data/contractor-invoices';
import { useContractorAlerts } from '@/data/contractors';
import { useUnreadMessages } from '@/data/messages';
import { ownerNotifications, useNotifications } from '@/data/notifications';
import { businessUsesSuper } from '@/data/super-rules';
import { logOut } from '@/lib/auth';
import { myMessagesHref } from '@/lib/messages-nav';
import { router } from '@/lib/nav';

import { ecStyles as s } from '../components/ec-ui';
import { EC_SECTIONS, type EcSectionId } from '../constants/sections';
import { useEcSettings } from '../data/ecommerce';

const icon = (ios: string, material: string) => ({ ios, android: material, web: material }) as never;

export function EcommerceMoreScreen() {
  const settings = useEcSettings();
  const business = useBusiness();
  const unread = ownerNotifications(useNotifications()).filter((n) => !n.read).length;
  const unreadMessages = useUnreadMessages();
  const toReview = useContractorInvoices().filter((i) => i.status === 'sent').length;
  const contractorAlerts = useContractorAlerts();
  const staff = settings.hasStaff;
  const contractors = settings.usesContractors || staff;
  const go = (href: string) => () => router.navigate(href as Href);
  /** A row for one of the sections in ../constants/sections.ts. */
  const section = (id: EcSectionId, divider = true) => <ActionRow key={id} icon={EC_SECTIONS[id].icon} label={EC_SECTIONS[id].title} onPress={go(`/ecommerce/${id}`)} showDivider={divider} />;

  return (
    <OwnerScreen>
      <PageHeader title="More" />
      {staff ? <InviteCodeCard /> : null}

      <Card title="Selling">
        <View>
          {section('customers', false)}
          {section('suppliers')}
          {section('shipping')}
          {section('marketing')}
          {section('ads')}
          {section('customer-inbox')}
          {section('reviews')}
          {section('content')}
          {section('analytics')}
        </View>
      </Card>

      <Card title="Money">
        <View>
          <ActionRow icon={icon('chart.pie.fill', 'account_balance_wallet')} label="Money" onPress={go('/ecommerce/money')} />
          <Text style={[s.small, { paddingBottom: 8 }]}>Profit, Expenses, Transactions, Payouts, Cash Flow and GST</Text>
        </View>
      </Card>

      <Card title="Planning">
        <View>
          {section('calendar', false)}
          {section('tasks')}
          <ActionRow icon={icon('lightbulb.fill', 'lightbulb')} label="AI Insights" onPress={go('/ecommerce/insights')} showDivider />
          <ActionRow
            icon={icon('bell.fill', 'notifications')}
            label={unread > 0 ? `Notifications (${unread} new)` : 'Notifications'}
            onPress={() => router.navigate({ pathname: '/alerts', params: { from: 'menu' } } as Href)}
            showDivider
          />
        </View>
      </Card>

      <Card title="Team">
        <View>
          <ActionRow
            icon={icon('envelope.fill', 'mail')}
            label={unreadMessages > 0 ? `Messages (${unreadMessages} unread)` : 'Messages'}
            onPress={() => expoRouter.push(myMessagesHref())}
          />
          {staff ? <ActionRow icon={icon('person.2.fill', 'group')} label="Employees" onPress={go('/employees')} showDivider /> : null}
          {staff ? <ActionRow icon={icon('person.badge.key.fill', 'admin_panel_settings')} label="Team access & performance" onPress={go('/ecommerce/team')} showDivider /> : null}
          {contractors ? (
            <ActionRow
              icon={icon('person.text.rectangle.fill', 'badge')}
              label={contractorAlerts > 0 ? `Contractors (${contractorAlerts} licence or insurance alert${contractorAlerts === 1 ? '' : 's'})` : 'Contractors'}
              onPress={go('/contractors')}
              showDivider
            />
          ) : null}
          {contractors ? (
            <ActionRow
              icon={icon('doc.plaintext.fill', 'request_quote')}
              label={toReview > 0 ? `Contractor Invoices (${toReview} to review)` : 'Contractor Invoices'}
              onPress={go('/contractor-invoices')}
              showDivider
            />
          ) : null}
          {staff ? <ActionRow icon={OwnerIcons.money} label="Payroll" onPress={go('/ecommerce/payroll')} showDivider /> : null}
          {staff ? <ActionRow icon={OwnerIcons.calendar} label="Roster" onPress={go('/ecommerce/roster')} showDivider /> : null}
          {staff ? <ActionRow icon={icon('airplane', 'flight_takeoff')} label="Leave & Pay Rates" onPress={go('/leave-settings')} showDivider /> : null}
          {staff && businessUsesSuper(business) ? <ActionRow icon={icon('banknote.fill', 'savings')} label="Super" onPress={go('/super')} showDivider /> : null}
          {!staff ? (
            <ActionRow icon={icon('person.badge.plus', 'person_add')} label="Hiring staff? Switch on payroll & team" onPress={go('/ecommerce/settings')} showDivider />
          ) : null}
        </View>
      </Card>

      <Card title="More ways to sell">
        <View>
          {section('events', false)}
          {section('wholesale')}
          {section('subscriptions')}
          {section('documents')}
        </View>
      </Card>

      <Card>
        <View>
          <ActionRow icon={icon('puzzlepiece.extension.fill', 'extension')} label="Integrations" onPress={go('/integrations')} />
          <ActionRow icon={icon('slider.horizontal.3', 'tune')} label="Settings" onPress={go('/ecommerce/settings')} showDivider />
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
