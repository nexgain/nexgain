import type { ReactNode } from 'react';
import type { Href } from 'expo-router';

import { DesktopShell, type NavSection } from '@/components/layout/desktop-shell';
import { useBusiness } from '@/data/business';
import { useContractorInvoices } from '@/data/contractor-invoices';
import { useContractorAlerts } from '@/data/contractors';
import { superStatusOf, useEmployeeSuper } from '@/data/employee-super';
import { useEmployees } from '@/data/employees';
import { ownerNotifications, useNotifications } from '@/data/notifications';
import { businessUsesGst, businessUsesSuper } from '@/data/super-rules';
import { logOut } from '@/lib/auth';
import { router } from '@/lib/nav';

/**
 * Entertainment & Leisure owner menu for the computer layout: the bottom tabs
 * plus everything on the More page. Phones keep the tab bar and More page.
 * (Matching ignores "/leisure", see withoutSystemPrefix in src/lib/nav.ts.)
 */
export function LeisureDesktopShell({ children }: { children: ReactNode }) {
  const unread = ownerNotifications(useNotifications()).filter((n) => !n.read).length;
  const toReview = useContractorInvoices().filter((i) => i.status === 'sent').length;
  const contractorAlerts = useContractorAlerts();
  const business = useBusiness();
  const superRecords = useEmployeeSuper();
  const stapledChecks = useEmployees().filter(
    (e) => superStatusOf(e, superRecords.find((r) => r.employeeId === e.id)) === 'Stapled fund check needed',
  ).length;

  const sections: NavSection[] = [
    {
      items: [
        { label: 'Home', icon: { ios: 'house.fill', android: 'home', web: 'home' }, href: '/leisure/dashboard' as Href, match: ['/dashboard'] },
        {
          label: 'Sales',
          icon: { ios: 'ticket.fill', android: 'point_of_sale', web: 'point_of_sale' },
          href: '/leisure/sales' as Href,
          match: ['/sales', '/sale/', '/record-sale', '/end-of-day', '/sales-types', '/invoice/'],
        },
        {
          label: 'Payroll',
          icon: { ios: 'dollarsign.circle.fill', android: 'payments', web: 'payments' },
          href: '/leisure/payroll' as Href,
          match: ['/payroll', '/payroll-bank'],
        },
        {
          label: 'Money',
          icon: { ios: 'chart.pie.fill', android: 'account_balance_wallet', web: 'account_balance_wallet' },
          href: '/leisure/finances' as Href,
          match: ['/finances', '/expenses', '/transactions', '/transaction/', '/spending', '/money/', '/receipt/', '/unmatched-receipts'],
        },
        { label: 'AI', icon: { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }, href: '/leisure/ai' as Href, match: ['/ai'] },
        { label: 'Insights', icon: { ios: 'lightbulb.fill', android: 'lightbulb', web: 'lightbulb' }, href: '/leisure/insights' as Href, match: ['/insights'] },
      ],
    },
    {
      title: 'Team',
      items: [
        { label: 'Roster', icon: { ios: 'calendar.badge.clock', android: 'event_note', web: 'event_note' }, href: '/leisure/roster' as Href, match: ['/roster'] },
        { label: 'Calendar', icon: { ios: 'calendar', android: 'calendar_month', web: 'calendar_month' }, href: '/leisure/venue-calendar' as Href, match: ['/venue-calendar'] },
        {
          label: 'Employees',
          icon: { ios: 'person.2.fill', android: 'group', web: 'group' },
          href: '/leisure/employees' as Href,
          match: ['/employees', '/employee/', '/employee-status'],
        },
        {
          label: 'Contractors',
          icon: { ios: 'person.text.rectangle.fill', android: 'badge', web: 'badge' },
          href: '/leisure/contractors' as Href,
          match: ['/contractors'],
          badge: contractorAlerts,
        },
        {
          label: 'Contractor Invoices',
          icon: { ios: 'doc.plaintext.fill', android: 'request_quote', web: 'request_quote' },
          href: '/leisure/contractor-invoices' as Href,
          match: ['/contractor-invoices', '/team-invoice/'],
          badge: toReview,
        },
      ],
    },
    {
      title: 'Business',
      items: [
        { label: 'GST', icon: { ios: 'doc.text.fill', android: 'receipt_long', web: 'receipt_long' }, href: '/leisure/gst' as Href, match: ['/gst'], hidden: !businessUsesGst(business) },
        {
          label: 'Super',
          icon: { ios: 'banknote.fill', android: 'savings', web: 'savings' },
          href: '/leisure/super' as Href,
          match: ['/super'],
          badge: stapledChecks,
          hidden: !businessUsesSuper(business),
        },
        {
          label: 'Accountant export',
          icon: { ios: 'square.and.arrow.up', android: 'ios_share', web: 'ios_share' },
          href: '/leisure/accountant-export' as Href,
          match: ['/accountant-export'],
        },
        {
          label: 'Notifications',
          icon: { ios: 'bell.fill', android: 'notifications', web: 'notifications' },
          // The menu adds "/leisure" (src/lib/nav.ts).
          href: { pathname: '/alerts', params: { from: 'menu' } } as Href,
          match: ['/alerts'],
          badge: unread,
        },
        {
          label: 'Integrations',
          icon: { ios: 'puzzlepiece.extension.fill', android: 'extension', web: 'extension' },
          href: '/leisure/integrations' as Href,
          match: ['/integrations'],
        },
        {
          label: 'Business Profile',
          icon: { ios: 'building.2.fill', android: 'store', web: 'store' },
          href: '/leisure/business-profile' as Href,
          match: ['/business-profile'],
        },
        { label: 'More', icon: { ios: 'ellipsis.circle.fill', android: 'more_horiz', web: 'more_horiz' }, href: '/leisure/menu' as Href, match: ['/menu'] },
      ],
    },
  ];

  return (
    <DesktopShell
      sections={sections}
      footer={{
        label: 'Log Out',
        icon: { ios: 'rectangle.portrait.and.arrow.right', android: 'logout', web: 'logout' },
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
