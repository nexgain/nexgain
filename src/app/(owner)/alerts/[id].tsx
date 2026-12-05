import { useCallback, useEffect } from 'react';
import { useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { router } from '@/lib/nav';
import { BackHandler } from 'react-native';

import { NotificationDetail, OWNER_PALETTE, type DetailAction } from '@/components/notifications/notification-views';
import { ScreenHeader } from '@/components/owner/invoices-ui';
import { Card, EmptyState, OwnerIcons, OwnerScreen } from '@/components/owner/ui';
import { markRead, typeInfo, useNotifications } from '@/data/notifications';

// Actions that already have a screen to go to; the rest are shown as coming soon.
const ACTION_ROUTES: Record<string, Href> = {
  'View full job details': '/roster',
  'Open roster': '/roster',
  'Open AI Assistant': '/ai-assistant',
  'Open GST': '/gst',
  'View invoice': '/invoices' as Href,
  'Create quote': { pathname: '/invoices/new', params: { kind: 'quote' } },
};

export default function OwnerNotificationDetail() {
  // from=dashboard: opened straight from the Dashboard, so back returns there.
  const { id, from } = useLocalSearchParams<{ id: string; from?: string }>();
  const goBackFromHere = () => (from === 'dashboard' ? router.navigate('/dashboard') : router.back());
  const n = useNotifications().find((x) => x.id === id && x.audience === 'owner');

  useEffect(() => {
    if (id) markRead(id);
  }, [id]);

  // Android's back button does the same as the back arrow.
  useFocusEffect(
    useCallback(() => {
      if (from !== 'dashboard') return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        router.navigate('/dashboard');
        return true;
      });
      return () => sub.remove();
    }, [from]),
  );

  if (!n) {
    return (
      <OwnerScreen>
        <ScreenHeader title="Notification" onBack={goBackFromHere} />
        <Card>
          <EmptyState icon={OwnerIcons.bell} message="This notification is no longer available." />
        </Card>
      </OwnerScreen>
    );
  }

  // The roster opens on the job's day, with a back arrow to return here.
  const openRoster = () =>
    router.navigate({ pathname: '/roster', params: { from: 'notification', date: n.relatedShift?.date ?? '' } });

  // Contractor invoices open the invoice the notification is about.
  const openInvoice = n.relatedId
    ? () => router.navigate({ pathname: '/team-invoice/[id]', params: { id: n.relatedId! } })
    : undefined;

  // NexGain Hospitality's (and Entertainment & Leisure's) overdue invoices open the
  // invoice (and its "Send reminder email" button). The link is kept inside the
  // business's own system (/hospitality or /leisure) by src/lib/nav.ts.
  const openHospitalityInvoice = (remind: boolean) =>
    n.relatedDocId
      ? () => router.navigate({ pathname: '/invoice/[id]' as never, params: { id: n.relatedDocId!, ...(remind ? { remind: '1' } : {}) } })
      : undefined;

  const actions: DetailAction[] = typeInfo(n).actions.map((label) => ({
    label,
    onPress:
      n.type === 'invoice_overdue' && label === 'Open invoice'
        ? openHospitalityInvoice(false)
        : n.type === 'invoice_overdue' && label === 'Send reminder email'
          ? openHospitalityInvoice(true)
          : label === 'Review contractor invoice'
        ? openInvoice
        : label === 'View transaction' && n.relatedId
          ? () => router.navigate({ pathname: '/transaction/[id]', params: { id: n.relatedId! } })
        : label === 'View quote' && n.relatedDocId
          ? () => router.navigate({ pathname: '/invoices/[id]', params: { id: n.relatedDocId! } })
          : ACTION_ROUTES[label] === '/roster'
            ? openRoster
            : ACTION_ROUTES[label]
              ? () => router.navigate(ACTION_ROUTES[label])
              : undefined,
  }));

  return (
    <OwnerScreen>
      <ScreenHeader title="Notification" onBack={goBackFromHere} />
      <NotificationDetail
        n={n}
        palette={OWNER_PALETTE}
        actions={actions}
        onOpenRelated={n.relatedShift ? openRoster : undefined}
      />
    </OwnerScreen>
  );
}
