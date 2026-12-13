import type { ReactNode } from 'react';
import type { Href } from 'expo-router';

import { DesktopShell, type NavSection } from '@/components/layout/desktop-shell';
import { useBusiness } from '@/data/business';
import { useContractorInvoices } from '@/data/contractor-invoices';
import { useContractorAlerts } from '@/data/contractors';
import { ownerNotifications, useNotifications } from '@/data/notifications';
import { businessUsesGst, businessUsesSuper } from '@/data/super-rules';
import { logOut } from '@/lib/auth';
import { router } from '@/lib/nav';

type Icon = NavSection['items'][number]['icon'];
const i = (ios: string, android: string) => ({ ios, android, web: android }) as Icon;

/**
 * NexGain Delivery & Logistics owner menu for the computer layout: the bottom
 * tabs plus everything on the More page. Phones keep the tab bar and More page.
 * (Matching ignores "/delivery", see withoutSystemPrefix in src/lib/nav.ts.)
 */
export function DeliveryDesktopShell({ children }: { children: ReactNode }) {
  const unread = ownerNotifications(useNotifications()).filter((n) => !n.read).length;
  const toReview = useContractorInvoices().filter((x) => x.status === 'sent').length;
  const contractorAlerts = useContractorAlerts();
  const business = useBusiness();
  const item = (label: string, icon: Icon, path: string, match: string[], extra: { badge?: number; hidden?: boolean } = {}) => ({ label, icon, href: `/delivery/${path}` as Href, match, ...extra });

  const sections: NavSection[] = [
    {
      items: [
        item('Home', i('house.fill', 'home'), 'dashboard', ['/dashboard']),
        item('Drivers & vans', i('person.2.fill', 'group'), 'drivers', ['/drivers', '/driver/']),
        item('Calendar', i('calendar', 'calendar_month'), 'calendar', ['/calendar', '/parcel/', '/inbound/']),
        item('AI', i('sparkles', 'auto_awesome'), 'ai', ['/ai']),
        item('AI Insights', i('lightbulb.fill', 'lightbulb'), 'insights', ['/insights']),
      ],
    },
    {
      title: 'Operations',
      items: [
        item('Timesheets', i('clock.fill', 'schedule'), 'timesheets', ['/timesheets', '/timesheet/']),
        item('Fuel', i('fuelpump.fill', 'local_gas_station'), 'fuel', ['/fuel']),
        item('Tolls & fines', i('road.lanes', 'toll'), 'tolls', ['/tolls']),
        item('Fleet', i('truck.box.fill', 'local_shipping'), 'fleet', ['/fleet', '/van/']),
        item('Manifests', i('doc.text.fill', 'description'), 'manifests', ['/manifests']),
        item('Routes', i('point.topleft.down.to.point.bottomright.curvepath.fill', 'route'), 'routes', ['/routes']),
        item('Live map', i('map.fill', 'map'), 'live-map', ['/live-map']),
        item('End of day', i('moon.fill', 'bedtime'), 'end-of-day', ['/end-of-day']),
        item('Incidents', i('exclamationmark.shield.fill', 'report'), 'incidents', ['/incidents']),
        item('Clients & rates', i('building.2.fill', 'store'), 'clients', ['/clients']),
        item('Reports', i('chart.bar.fill', 'bar_chart'), 'reports', ['/reports']),
      ],
    },
    {
      title: 'Team & money',
      items: [
        item('Payroll', i('dollarsign.circle.fill', 'payments'), 'payroll', ['/payroll', '/payroll-bank', '/stp']),
        item('Employees', i('person.2.fill', 'group'), 'employees', ['/employees', '/employee/', '/employee-status']),
        item('Subcontractors', i('person.text.rectangle.fill', 'badge'), 'contractors', ['/contractors'], { badge: contractorAlerts }),
        item('Contractor invoices', i('doc.plaintext.fill', 'request_quote'), 'contractor-invoices', ['/contractor-invoices', '/team-invoice/'], { badge: toReview }),
        item('Transactions', i('list.bullet.rectangle.fill', 'receipt_long'), 'transactions', ['/transactions', '/transaction/', '/receipt/', '/unmatched-receipts', '/spending', '/expenses', '/money']),
        item('GST', i('doc.text.fill', 'receipt_long'), 'gst', ['/gst'], { hidden: !businessUsesGst(business) }),
        item('Super', i('banknote.fill', 'savings'), 'super', ['/super'], { hidden: !businessUsesSuper(business) }),
        item('Messages', i('bubble.left.and.bubble.right.fill', 'forum'), 'messages', ['/messages']),
      ],
    },
    {
      title: 'Business',
      items: [
        { label: 'Notifications', icon: i('bell.fill', 'notifications'), href: { pathname: '/alerts', params: { from: 'menu' } } as Href, match: ['/alerts'], badge: unread },
        item('Integrations', i('puzzlepiece.extension.fill', 'extension'), 'integrations', ['/integrations']),
        item('Delivery settings', i('slider.horizontal.3', 'tune'), 'settings', ['/settings']),
        item('Business Profile', i('building.2.fill', 'store'), 'business-profile', ['/business-profile']),
        item('More', i('ellipsis.circle.fill', 'more_horiz'), 'menu', ['/menu']),
      ],
    },
  ];

  return (
    <DesktopShell
      sections={sections}
      footer={{
        label: 'Log Out',
        icon: i('rectangle.portrait.and.arrow.right', 'logout'),
        href: '/',
        match: [],
        onPress: async () => {
          await logOut();
          router.replace('/');
        },
      }}>
      {children}
    </DesktopShell>
  );
}
