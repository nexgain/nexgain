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

import { useIsAgency } from '../data/realestate';

/**
 * NexGain Real Estate owner menu for the computer layout: the bottom tabs plus
 * everything on the More page. Solo agents never see payroll, super, STP,
 * agents, employees or contractors. Phones keep the tab bar and More page.
 * (Matching ignores "/realestate", see withoutSystemPrefix in src/lib/nav.ts.)
 */
export function RealEstateDesktopShell({ children }: { children: ReactNode }) {
  const agency = useIsAgency();
  const unread = ownerNotifications(useNotifications()).filter((n) => !n.read).length;
  const toReview = useContractorInvoices().filter((i) => i.status === 'sent').length;
  const contractorAlerts = useContractorAlerts();
  const business = useBusiness();

  const sections: NavSection[] = [
    {
      items: [
        { label: 'Home', icon: { ios: 'house.fill', android: 'home', web: 'home' }, href: '/realestate/dashboard' as Href, match: ['/dashboard'] },
        {
          label: 'Listings',
          icon: { ios: 'building.2.fill', android: 'apartment', web: 'apartment' },
          href: '/realestate/listings' as Href,
          match: ['/listings', '/listing/'],
        },
        { label: 'Leads', icon: { ios: 'person.crop.circle.badge.plus', android: 'person_add', web: 'person_add' }, href: '/realestate/leads' as Href, match: ['/leads', '/lead/'] },
        {
          label: 'Agents',
          icon: { ios: 'person.2.fill', android: 'group', web: 'group' },
          href: '/realestate/agents' as Href,
          match: ['/agents', '/agent/'],
          hidden: !agency,
        },
        { label: 'Rentals', icon: { ios: 'key.fill', android: 'key', web: 'key' }, href: '/realestate/rentals' as Href, match: ['/rentals', '/rental/'], hidden: !agency },
        {
          label: 'Money',
          icon: { ios: 'chart.pie.fill', android: 'account_balance_wallet', web: 'account_balance_wallet' },
          href: '/realestate/money' as Href,
          match: ['/money', '/expenses', '/transactions', '/transaction/', '/spending', '/receipt/', '/unmatched-receipts'],
        },
        { label: 'AI', icon: { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }, href: '/realestate/ai' as Href, match: ['/ai'] },
        { label: 'AI Insights', icon: { ios: 'lightbulb.fill', android: 'lightbulb', web: 'lightbulb' }, href: '/realestate/insights' as Href, match: ['/insights'] },
      ],
    },
    {
      title: 'Team',
      items: [
        {
          label: 'Payroll & Super',
          icon: { ios: 'dollarsign.circle.fill', android: 'payments', web: 'payments' },
          href: '/realestate/payroll-super' as Href,
          match: ['/payroll-super', '/payroll', '/payroll-bank'],
          hidden: !agency,
        },
        {
          label: 'Employees',
          icon: { ios: 'person.2.fill', android: 'group', web: 'group' },
          href: '/realestate/employees' as Href,
          match: ['/employees', '/employee/', '/employee-status'],
          hidden: !agency,
        },
        {
          label: 'Contractors',
          icon: { ios: 'person.text.rectangle.fill', android: 'badge', web: 'badge' },
          href: '/realestate/contractors' as Href,
          match: ['/contractors'],
          badge: contractorAlerts,
          hidden: !agency,
        },
        {
          label: 'Contractor Invoices',
          icon: { ios: 'doc.plaintext.fill', android: 'request_quote', web: 'request_quote' },
          href: '/realestate/contractor-invoices' as Href,
          match: ['/contractor-invoices', '/team-invoice/'],
          badge: toReview,
          hidden: !agency,
        },
      ],
    },
    {
      title: 'Business',
      items: [
        { label: 'GST', icon: { ios: 'doc.text.fill', android: 'receipt_long', web: 'receipt_long' }, href: '/realestate/gst' as Href, match: ['/gst'], hidden: !businessUsesGst(business) },
        {
          label: 'Super',
          icon: { ios: 'banknote.fill', android: 'savings', web: 'savings' },
          href: '/realestate/super' as Href,
          match: ['/super'],
          hidden: !agency || !businessUsesSuper(business),
        },
        {
          label: 'Real estate settings',
          icon: { ios: 'slider.horizontal.3', android: 'tune', web: 'tune' },
          href: '/realestate/settings' as Href,
          match: ['/settings'],
        },
        {
          label: 'Notifications',
          icon: { ios: 'bell.fill', android: 'notifications', web: 'notifications' },
          href: { pathname: '/alerts', params: { from: 'menu' } } as Href,
          match: ['/alerts'],
          badge: unread,
        },
        {
          label: 'Integrations',
          icon: { ios: 'puzzlepiece.extension.fill', android: 'extension', web: 'extension' },
          href: '/realestate/integrations' as Href,
          match: ['/integrations'],
        },
        {
          label: 'Business Profile',
          icon: { ios: 'building.2.fill', android: 'store', web: 'store' },
          href: '/realestate/business-profile' as Href,
          match: ['/business-profile'],
        },
        { label: 'More', icon: { ios: 'ellipsis.circle.fill', android: 'more_horiz', web: 'more_horiz' }, href: '/realestate/menu' as Href, match: ['/menu'] },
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
