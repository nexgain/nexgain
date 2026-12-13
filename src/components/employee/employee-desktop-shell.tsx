import type { ReactNode } from 'react';
import { router } from '@/lib/nav';

import { DesktopShell, type NavSection } from '@/components/layout/desktop-shell';
import { useBusiness } from '@/data/business';
import { useCurrentEmployee } from '@/data/current-employee';
import { systemOf } from '@/data/systems';
import { useMyRecord } from '@/systems/realestate/screens/listing-edit-screen';
import { isContractor } from '@/data/employees';
import { employeeNotifications, useNotifications } from '@/data/notifications';
import { logOut } from '@/lib/auth';

/**
 * Employee menu for the computer layout: the same tabs as the phone tab bar
 * (contractors see Invoices and Paid instead of Payslips) plus their account pages.
 */
export function EmployeeDesktopShell({ children }: { children: ReactNode }) {
  const me = useCurrentEmployee();
  const unread = employeeNotifications(useNotifications(), me?.id ?? null).filter((n) => !n.read).length;
  const contractor = isContractor(me);
  const realEstate = systemOf(useBusiness()) === 'realestate';
  // NexGain Delivery & Logistics drivers: Today, Scan, Fuel & tolls and their Profile.
  const delivery = systemOf(useBusiness()) === 'delivery';
  // NexGain Real Estate staff (not agents): My Schedule (shifts) instead of Listings.
  const realEstateStaff = useMyRecord()?.workerGroup === 'staff';

  const sections: NavSection[] = [
    {
      items: [
        {
          label: delivery ? 'Today' : 'Home',
          icon: { ios: 'house.fill', android: 'home', web: 'home' },
          href: '/home',
          match: ['/home', '/stop/', '/van-check', '/driver-eod'],
        },
        { label: 'Scan', icon: { ios: 'barcode.viewfinder', android: 'barcode_scanner', web: 'barcode_scanner' }, href: '/delivery/scan', match: ['/scan'], hidden: !delivery },
        { label: 'Fuel & tolls', icon: { ios: 'fuelpump.fill', android: 'local_gas_station', web: 'local_gas_station' }, href: '/delivery/fuel-tolls', match: ['/fuel-tolls'], hidden: !delivery },
        // NexGain Real Estate staff only: their own listings.
        {
          label: 'Listings',
          icon: { ios: 'building.2.fill', android: 'apartment', web: 'apartment' },
          href: '/realestate/my-listings',
          match: ['/my-listings', '/my-listing/'],
          hidden: !realEstate || realEstateStaff,
        },
        {
          label: 'Roster',
          icon: { ios: 'calendar', android: 'calendar_month', web: 'calendar_month' },
          href: '/my-roster',
          match: ['/my-roster', '/job-details', '/job-report'],
          // NexGain Real Estate staff book their own schedule instead; delivery drivers have runs.
          hidden: realEstate || delivery,
        },
        // NexGain Real Estate staff only: their schedule (open homes, inspections...).
        {
          label: 'Schedule',
          icon: { ios: 'calendar', android: 'calendar_month', web: 'calendar_month' },
          href: realEstateStaff ? '/realestate/my-shifts' : '/realestate/my-schedule',
          match: realEstateStaff ? ['/my-shifts'] : ['/my-schedule', '/my-event/'],
          hidden: !realEstate,
        },
        {
          label: 'Invoices',
          icon: { ios: 'doc.plaintext.fill', android: 'request_quote', web: 'request_quote' },
          href: '/my-invoices',
          match: ['/my-invoices', '/contractor-invoice/'],
          hidden: !contractor,
        },
        {
          label: 'Payslips',
          icon: { ios: 'doc.text.fill', android: 'receipt_long', web: 'receipt_long' },
          href: '/payslips',
          match: ['/payslips', '/payslip/'],
          hidden: contractor,
        },
        {
          label: 'Paid',
          icon: { ios: 'checkmark.seal.fill', android: 'paid', web: 'paid' },
          href: '/paid',
          match: ['/paid'],
          hidden: !contractor,
        },
        {
          label: 'Notifications',
          icon: { ios: 'bell.fill', android: 'notifications', web: 'notifications' },
          href: '/notifications',
          match: ['/notifications', '/notification/'],
          badge: unread,
        },
      ],
    },
    {
      title: 'Account',
      items: [
        {
          label: 'My Profile',
          icon: { ios: 'person.fill', android: 'person', web: 'person' },
          href: '/profile',
          match: ['/profile', '/super-details'],
        },
        {
          label: 'Availability',
          icon: { ios: 'calendar.badge.clock', android: 'event_available', web: 'event_available' },
          href: '/availability',
          match: ['/availability'],
          hidden: realEstate || delivery,
        },
        {
          label: 'Qualifications',
          icon: { ios: 'rosette', android: 'workspace_premium', web: 'workspace_premium' },
          href: '/qualifications',
          match: ['/qualifications', '/add-qualification'],
        },
        {
          // Payment, tax, employment, help and contact pages.
          label: realEstate ? 'Licence & pay' : delivery ? 'Profile & pay' : 'More',
          icon: { ios: 'ellipsis.circle.fill', android: 'more_horiz', web: 'more_horiz' },
          // NexGain Real Estate: their Profile tab (licence, how they're paid, the account pages).
          href: realEstate ? '/realestate/me' : delivery ? '/delivery/me' : '/more',
          match: realEstate || delivery ? ['/me', '/account/', '/report-incident'] : ['/more', '/account/'],
        },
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
