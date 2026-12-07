// "Legal" on the More page of every system (owners and workers): opens /legal
// (Terms of Service, Worker Terms, Privacy Policy, Booking Terms, with versions).
import { router } from 'expo-router';

import { Card as EmployeeCard, IconBadge, ListRow } from '@/components/employee/ui';
import { ActionRow, Card } from '@/components/owner/ui';
import { LEGAL_DOCS } from '@/constants/legal';

const ICON = { ios: 'doc.text.magnifyingglass', android: 'gavel', web: 'gavel' } as const;
const open = () => router.push('/legal');

/** Owner More page (owner look). */
export function OwnerLegalCard() {
  return (
    <Card>
      <ActionRow icon={ICON} label="Legal: Terms & Privacy" onPress={open} />
    </Card>
  );
}

/** Worker More / Profile page (staff look). */
export function EmployeeLegalCard() {
  return (
    <EmployeeCard>
      <ListRow icon={<IconBadge name={ICON} />} title="Legal" subtitle={`Terms & Privacy (version ${LEGAL_DOCS.worker_terms.version})`} onPress={open} />
    </EmployeeCard>
  );
}
