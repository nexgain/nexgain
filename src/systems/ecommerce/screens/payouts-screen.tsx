// NexGain E-commerce: Payouts (Money › Payouts). Money paid out to the bank by
// Shopify Payments (with fees), and later PayPal / Afterpay / Zip. Stripe
// payouts already show in Transactions (NexGain's Stripe connection). Each
// payout is matched to its bank deposit (same amount, paid in 0–5 days later,
// from the bank feed); the owner confirms each match.
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";

import {
  Badge,
  Button,
  Card,
  EmptyState,
  goBack,
  OwnerScreen,
  PageHeader,
} from "@/components/owner/ui";
import { Colors as C } from "@/constants/theme";
import { formatMoney } from "@/data/payroll";

import { EcIcons, ecStyles as s, Tile, Tiles } from "../components/ec-ui";
import { loadPayouts, type Payout } from "../data/channels";
import {
  confirmPayout,
  depositMatches,
  loadDeposits,
  type BankDeposit,
} from "../data/money";

const SOURCE: Record<string, string> = {
  shopify_payments: "Shopify Payments",
  stripe: "Stripe",
  paypal: "PayPal",
  afterpay: "Afterpay",
  zip: "Zip",
};

export function EcommercePayoutsScreen({
  footer,
}: {
  footer?: React.ReactNode;
}) {
  const [list, setList] = useState<Payout[] | null>(null);
  const [cutoff] = useState(() => Date.now() - 30 * 86_400_000);
  const [deposits, setDeposits] = useState<BankDeposit[]>([]);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(() => {
    loadPayouts().then((p) => {
      setList(p);
      const first = p
        .map((x) => x.paidOn)
        .filter(Boolean)
        .sort()[0];
      if (first) loadDeposits(first).then(setDeposits);
    });
  }, []);
  useFocusEffect(refresh);
  const taken = new Set(
    (list ?? []).map((p) => p.bankTransactionId).filter(Boolean) as string[],
  );
  const match = async (id: string, bankId: string | null) => {
    const e = await confirmPayout(id, bankId);
    setError(e);
    if (!e) refresh();
  };
  const last30 = (list ?? []).filter(
    (p) => p.paidOn && new Date(p.paidOn).getTime() > cutoff,
  );
  return (
    <OwnerScreen>
      <PageHeader
        title="Payouts"
        subtitle="Money your stores and payment apps paid into your bank."
        onBack={() => goBack("/ecommerce/money" as never)}
      />
      {list === null ? (
        <ActivityIndicator color={C.accent} />
      ) : (
        <>
          <Tiles columns={2}>
            <Tile
              label="Paid out (30 days)"
              value={formatMoney(
                last30.reduce((t, p) => t + p.net, 0),
                { cents: false },
              )}
            />
            <Tile
              label="Fees (30 days)"
              value={formatMoney(last30.reduce((t, p) => t + p.fees, 0))}
            />
          </Tiles>
          {list.length === 0 ? (
            <Card>
              <EmptyState
                icon={EcIcons.orders}
                message="No payouts yet. Shopify Payments payouts come in with your Shopify connection. Stripe payouts show in Transactions."
              />
            </Card>
          ) : (
            <View style={s.listCard}>
              {list.map((p, i) => (
                <View
                  key={p.id}
                  style={[{ paddingVertical: 12, gap: 6 }, i > 0 && s.divider]}
                >
                  <View style={s.row}>
                    <View style={s.flex}>
                      <Text style={s.title}>
                        {SOURCE[p.source] ?? p.source}
                      </Text>
                      <Text style={s.small}>
                        {p.paidOn ?? "Date not set"} · sales{" "}
                        {formatMoney(p.gross)} · fees {formatMoney(p.fees)}
                      </Text>
                    </View>
                    <View style={{ alignItems: "flex-end", gap: 4 }}>
                      <Text style={s.title}>{formatMoney(p.net)}</Text>
                      <Badge
                        label={p.confirmedAt ? "Matched" : p.status || "Paid"}
                        tone={p.confirmedAt ? "success" : "neutral"}
                      />
                    </View>
                  </View>
                  {p.confirmedAt ? (
                    <Text style={s.small} onPress={() => match(p.id, null)}>
                      In your bank ✓ (tap to unmatch)
                    </Text>
                  ) : (
                    depositMatches(p, deposits, taken)
                      .slice(0, 2)
                      .map((d) => (
                        <View key={d.id} style={s.row}>
                          <Text style={[s.small, s.flex]}>
                            Bank deposit {d.date}: {formatMoney(d.amount)}{" "}
                            {d.description}
                          </Text>
                          <Button
                            label="This is it"
                            variant="secondary"
                            onPress={() => match(p.id, d.id)}
                          />
                        </View>
                      ))
                  )}
                </View>
              ))}
            </View>
          )}
          {error ? <Text style={s.danger}>{error}</Text> : null}
          <Text style={s.small}>
            Payouts are matched to deposits from your connected bank (Money ›
            Transactions). Confirm each one so you know every payout arrived.
          </Text>
          {footer}
          <Text style={s.small}>
            PayPal, Afterpay and Zip payouts: coming soon.
          </Text>
        </>
      )}
    </OwnerScreen>
  );
}
