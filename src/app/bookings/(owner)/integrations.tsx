import { SalesConnections } from '@/components/owner/sales-connections';
import { ConnectApps } from '@/systems/bookings/components/owner/connect-apps';
import { goBack, OwnerScreen, PageHeader } from '@/systems/bookings/components/owner/ui';
import { updateBusiness, useBusiness } from '@/data/business';
import { toggleBusinessApp, useBusinessApps } from '@/data/business-apps';
import { useRefreshConnectedAccountsOnFocus } from '@/data/connected-accounts';

// More > Integrations: Email (Gmail and Outlook can be connected so emails send
// straight from the owner's address), Bank account (transactions come into the
// Transactions tab) and Card payments (Stripe, for booking deposits). Other apps
// are hidden for now (src/constants/features.ts).
export default function IntegrationsScreen() {
  const business = useBusiness();
  const apps = useBusinessApps();
  useRefreshConnectedAccountsOnFocus();

  return (
    <OwnerScreen>
      <PageHeader
        onBack={() => goBack()}
        title="Integrations"
        subtitle="Send quotes and invoices from your own email address, bring your business bank transactions into NexGain, and take booking deposits by card with Stripe."
      />
      <ConnectApps
        theme="dark"
        emailApp={business?.emailApp ?? 'other'}
        onEmailAppChange={(emailApp) => updateBusiness({ emailApp })}
        apps={apps}
        onToggleApp={toggleBusinessApp}
        showStripe
      />
      <SalesConnections />
    </OwnerScreen>
  );
}
