// NexGain Delivery & Logistics: More (everything that isn't in the tab bar).
//   Operations: Timesheets, Fuel, Tolls & fines, Fleet, Clients & rates,
//               Manifests, Routes, Live map, End of day, Incidents, Reports.
//   Team & money: Payroll (employees only), Subcontractors, Contractor
//               invoices, Employees, Super, Transactions, GST, Messages.
//   Business: AI Insights, Integrations, Delivery settings, Business profile.
// Log out, then Delete Account, at the bottom (the same as every system).
import { router as expoRouter, type Href } from 'expo-router';
import { View } from 'react-native';

import { DeleteAccountButton } from '@/components/account/delete-account';
import { OwnerLegalCard } from '@/components/legal/legal-link';
import { InviteCodeCard } from '@/components/owner/employee-ui';
import { ActionRow, Card, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { useBusiness } from '@/data/business';
import { useContractorInvoices } from '@/data/contractor-invoices';
import { useContractorAlerts } from '@/data/contractors';
import { useUnreadMessages } from '@/data/messages';
import { ownerNotifications, useNotifications } from '@/data/notifications';
import { businessUsesGst, businessUsesSuper } from '@/data/super-rules';
import { logOut } from '@/lib/auth';
import { myMessagesHref } from '@/lib/messages-nav';
import { router } from '@/lib/nav';

import { DlIcons } from '../components/dl-ui';

const icon = (ios: string, material: string) => ({ ios, android: material, web: material }) as never;

export function DeliveryMoreScreen() {
  const business = useBusiness();
  const unread = ownerNotifications(useNotifications()).filter((n) => !n.read).length;
  const unreadMessages = useUnreadMessages();
  const toReview = useContractorInvoices().filter((i) => i.status === 'sent').length;
  const contractorAlerts = useContractorAlerts();
  const go = (href: string) => () => router.navigate(href as Href);

  return (
    <OwnerScreen>
      <PageHeader title="More" />
      {/* Drivers join with this code (or the link) in the NexGain app. */}
      <InviteCodeCard />
      <Card title="Operations">
        <View>
          <ActionRow icon={DlIcons.clock} label="Timesheets" onPress={go('/delivery/timesheets')} />
          <ActionRow icon={DlIcons.fuel} label="Fuel" onPress={go('/delivery/fuel')} showDivider />
          <ActionRow icon={DlIcons.toll} label="Tolls & fines" onPress={go('/delivery/tolls')} showDivider />
          <ActionRow icon={DlIcons.truck} label="Fleet" onPress={go('/delivery/fleet')} showDivider />
          <ActionRow icon={icon('building.2.fill', 'store')} label="Clients & rates" onPress={go('/delivery/clients')} showDivider />
          <ActionRow icon={DlIcons.doc} label="Manifests" onPress={go('/delivery/manifests')} showDivider />
          <ActionRow icon={DlIcons.route} label="Routes" onPress={go('/delivery/routes')} showDivider />
          <ActionRow icon={DlIcons.map} label="Live map" onPress={go('/delivery/live-map')} showDivider />
          <ActionRow icon={icon('moon.fill', 'bedtime')} label="End of day" onPress={go('/delivery/end-of-day')} showDivider />
          <ActionRow icon={DlIcons.shield} label="Incidents" onPress={go('/delivery/incidents')} showDivider />
          <ActionRow icon={DlIcons.chart} label="Reports" onPress={go('/delivery/reports')} showDivider />
        </View>
      </Card>
      <Card title="Team & money">
        <View>
          <ActionRow icon={OwnerIcons.money} label="Payroll (employees)" onPress={go('/payroll')} />
          <ActionRow
            icon={icon('doc.plaintext.fill', 'request_quote')}
            label={toReview > 0 ? `Contractor invoices (${toReview} to review)` : 'Contractor invoices'}
            onPress={go('/contractor-invoices')}
            showDivider
          />
          <ActionRow
            icon={icon('person.text.rectangle.fill', 'badge')}
            label={contractorAlerts > 0 ? `Subcontractors (${contractorAlerts} alert${contractorAlerts === 1 ? '' : 's'})` : 'Subcontractors'}
            onPress={go('/contractors')}
            showDivider
          />
          <ActionRow icon={icon('person.2.fill', 'group')} label="Employees" onPress={go('/employees')} showDivider />
          {businessUsesSuper(business) ? <ActionRow icon={icon('banknote.fill', 'savings')} label="Super" onPress={go('/super')} showDivider /> : null}
          <ActionRow icon={OwnerIcons.calendar} label="Leave & Pay Rates" onPress={go('/leave-settings')} showDivider />
          <ActionRow icon={OwnerIcons.card} label="Transactions" onPress={go('/transactions')} showDivider />
          {businessUsesGst(business) ? <ActionRow icon={OwnerIcons.receipt} label="GST" onPress={go('/gst')} showDivider /> : null}
          <ActionRow icon={icon('envelope.fill', 'mail')} label={unreadMessages > 0 ? `Messages (${unreadMessages} unread)` : 'Messages'} onPress={() => expoRouter.push(myMessagesHref())} showDivider />
        </View>
      </Card>
      <Card title="Business">
        <View>
          <ActionRow icon={icon('bell.fill', 'notifications')} label={unread > 0 ? `Notifications (${unread} new)` : 'Notifications'} onPress={() => router.navigate({ pathname: '/alerts', params: { from: 'menu' } } as Href)} />
          <ActionRow icon={icon('lightbulb.fill', 'lightbulb')} label="AI Insights" onPress={go('/delivery/insights')} showDivider />
          <ActionRow icon={icon('puzzlepiece.extension.fill', 'extension')} label="Integrations" onPress={go('/integrations')} showDivider />
          <ActionRow icon={icon('slider.horizontal.3', 'tune')} label="Delivery settings" onPress={go('/delivery/settings')} showDivider />
          <ActionRow icon={icon('building.2.fill', 'store')} label="Business Profile" onPress={go('/business-profile')} showDivider />
          <ActionRow icon={icon('square.and.arrow.up', 'ios_share')} label="Accountant export" onPress={go('/accountant-export')} showDivider />
        </View>
      </Card>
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
