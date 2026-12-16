// NexGain E-commerce: Money (from More). Profit, Expenses, Transactions,
// Payouts, Cash Flow and GST. Expenses, Transactions (with bank linking) and
// GST are the shared screens every system uses; Profit, Payouts (matched to the
// bank) and Cash Flow (forecast, budget, break-even, software, loans, tax) are
// e-commerce's own.
import type { Href } from 'expo-router';
import { View } from 'react-native';

import { ActionRow, Card, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { GstTile } from '@/components/owner/gst-tile';
import { useBusiness } from '@/data/business';
import { businessUsesGst } from '@/data/super-rules';
import { router } from '@/lib/nav';

import { EC_SECTIONS } from '../constants/sections';

const icon = (ios: string, material: string) => ({ ios, android: material, web: material }) as never;

export function EcommerceMoneyScreen() {
  const usesGst = businessUsesGst(useBusiness());
  const go = (href: string) => () => router.navigate(href as Href);
  return (
    <OwnerScreen>
      <PageHeader title="Money" subtitle="Profit, spending, payouts and GST." onBack={() => goBack('/ecommerce/menu' as never)} />
      <Card>
        <View>
          <ActionRow icon={EC_SECTIONS.profit.icon} label="Profit" onPress={go('/ecommerce/profit')} />
          <ActionRow icon={icon('cart.fill', 'shopping_cart')} label="Expenses" onPress={go('/expenses')} showDivider />
          <ActionRow icon={OwnerIcons.card} label="Transactions" onPress={go('/transactions')} showDivider />
          <ActionRow icon={EC_SECTIONS.payouts.icon} label="Payouts" onPress={go('/ecommerce/payouts')} showDivider />
          <ActionRow icon={EC_SECTIONS['cash-flow'].icon} label="Cash Flow" onPress={go('/ecommerce/cash-flow')} showDivider />
          {usesGst ? <ActionRow icon={OwnerIcons.receipt} label="GST" onPress={go('/gst')} showDivider /> : null}
        </View>
      </Card>
      <GstTile />
    </OwnerScreen>
  );
}
