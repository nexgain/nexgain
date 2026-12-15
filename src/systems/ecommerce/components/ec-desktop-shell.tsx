import type { ReactNode } from 'react';
import type { Href } from 'expo-router';

import { DesktopShell, type NavSection } from '@/components/layout/desktop-shell';
import { useBusiness } from '@/data/business';
import { useContractorInvoices } from '@/data/contractor-invoices';
import { useContractorAlerts } from '@/data/contractors';
import { ownerNotifications, useNotifications } from '@/data/notifications';
import { businessUsesGst } from '@/data/super-rules';
import { logOut } from '@/lib/auth';
import { router } from '@/lib/nav';

import { EC_SECTIONS, type EcSectionId } from '../constants/sections';
import { useEcSettings } from '../data/ecommerce';

const i = (ios: string, android: string) => ({ ios, android, web: android }) as never;

/**
 * NexGain E-commerce owner menu for the computer layout: the bottom tabs plus
 * the More page's main sections. Businesses without staff never see payroll,
 * roster or employees. Phones keep the tab bar and More page.
 * (Matching ignores "/ecommerce", see withoutSystemPrefix in src/lib/nav.ts.)
 */
export function EcommerceDesktopShell({ children }: { children: ReactNode }) {
  const settings = useEcSettings();
  const unread = ownerNotifications(useNotifications()).filter((n) => !n.read).length;
  const toReview = useContractorInvoices().filter((x) => x.status === 'sent').length;
  const contractorAlerts = useContractorAlerts();
  const business = useBusiness();
  const staff = settings.hasStaff;
  const contractors = settings.usesContractors || staff;
  const section = (id: EcSectionId) => ({ label: EC_SECTIONS[id].title, icon: EC_SECTIONS[id].icon, href: `/ecommerce/${id}` as Href, match: [`/${id}`] });

  const sections: NavSection[] = [
    {
      items: [
        { label: 'Home', icon: i('house.fill', 'home'), href: '/ecommerce/dashboard' as Href, match: ['/dashboard'] },
        { label: 'Orders', icon: i('shippingbox.fill', 'local_shipping'), href: '/ecommerce/orders' as Href, match: ['/orders', '/order/', '/new-order'] },
        { label: 'Products', icon: i('tag.fill', 'sell'), href: '/ecommerce/products' as Href, match: ['/products', '/new-product'] },
        { label: 'AI', icon: i('sparkles', 'auto_awesome'), href: '/ecommerce/ai' as Href, match: ['/ai'] },
        { label: 'AI Insights', icon: i('lightbulb.fill', 'lightbulb'), href: '/ecommerce/insights' as Href, match: ['/insights'] },
      ],
    },
    {
      title: 'Selling',
      items: [section('customers'), section('suppliers'), section('shipping'), section('marketing'), section('ads'), section('customer-inbox'), section('analytics')],
    },
    {
      title: 'Money',
      items: [
        {
          label: 'Money',
          icon: i('chart.pie.fill', 'account_balance_wallet'),
          href: '/ecommerce/money' as Href,
          match: ['/money', '/profit', '/payouts', '/cash-flow', '/expenses', '/transactions', '/transaction/', '/spending', '/receipt/', '/unmatched-receipts'],
        },
        { label: 'GST', icon: i('doc.text.fill', 'receipt_long'), href: '/ecommerce/gst' as Href, match: ['/gst'], hidden: !businessUsesGst(business) },
      ],
    },
    {
      title: 'Team',
      items: [
        { label: 'Messages', icon: i('envelope.fill', 'mail'), href: '/ecommerce/messages' as Href, match: ['/messages'] },
        { label: 'Employees', icon: i('person.2.fill', 'group'), href: '/ecommerce/employees' as Href, match: ['/employees', '/employee/', '/employee-status'], hidden: !staff },
        { label: 'Contractors', icon: i('person.text.rectangle.fill', 'badge'), href: '/ecommerce/contractors' as Href, match: ['/contractors'], badge: contractorAlerts, hidden: !contractors },
        {
          label: 'Contractor Invoices',
          icon: i('doc.plaintext.fill', 'request_quote'),
          href: '/ecommerce/contractor-invoices' as Href,
          match: ['/contractor-invoices', '/team-invoice/'],
          badge: toReview,
          hidden: !contractors,
        },
        { label: 'Payroll', icon: i('dollarsign.circle.fill', 'payments'), href: '/ecommerce/payroll' as Href, match: ['/payroll', '/payroll-bank', '/stp', '/super'], hidden: !staff },
        { label: 'Roster', icon: i('calendar', 'calendar_month'), href: '/ecommerce/roster' as Href, match: ['/roster'], hidden: !staff },
      ],
    },
    {
      title: 'Business',
      items: [
        { label: 'Notifications', icon: i('bell.fill', 'notifications'), href: { pathname: '/alerts', params: { from: 'menu' } } as Href, match: ['/alerts'], badge: unread },
        { label: 'Integrations', icon: i('puzzlepiece.extension.fill', 'extension'), href: '/ecommerce/integrations' as Href, match: ['/integrations', '/tyro'] },
        { label: 'Settings', icon: i('slider.horizontal.3', 'tune'), href: '/ecommerce/settings' as Href, match: ['/settings'] },
        { label: 'Business Profile', icon: i('building.2.fill', 'store'), href: '/ecommerce/business-profile' as Href, match: ['/business-profile'] },
        { label: 'More', icon: i('ellipsis.circle.fill', 'more_horiz'), href: '/ecommerce/menu' as Href, match: ['/menu'] },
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
