import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ChoiceRow, SaveNote } from '@/systems/bookings/components/owner/booking-ui';
import { parsePriceText } from '@/systems/bookings/components/owner/staff-prices-card';
import { FormField, SwitchRow, TextField } from '@/systems/bookings/components/owner/form';
import { Segmented } from '@/systems/bookings/components/owner/invoices-ui';
import { StripeConnectCard } from '@/systems/bookings/components/owner/stripe-connect-card';
import { Card, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/systems/bookings/components/owner/ui';
import { useStripeStatus } from '@/data/stripe';
import { useTyro } from '@/data/tyro';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import {
  cancellationFeeFor,
  currencyCode,
  currencySymbol,
  depositExample,
  depositFor,
  formatPrice,
  parseDepositText,
  remainingAfterDeposit,
  updateBookingSettings,
  useBookingServices,
  useBookingSettings,
  type BookingSettings,
} from '@/systems/bookings/data/bookings';

const AMOUNT_TYPES = [
  { value: 'fixed', label: 'Fixed amount' },
  { value: 'percent', label: '% of the price' },
] as const;
const depositTypes = () =>
  [
    { value: 'fixed', label: `Flat amount (${currencySymbol()})` },
    { value: 'percent', label: 'Percentage (%)' },
  ] as const;
const WINDOW_CHOICES = [1, 2, 4, 6, 12, 24, 48, 72].map((h) => ({ value: h, label: `Less than ${h} hour${h === 1 ? '' : 's'} before` }));

type Message = { tone: 'ok' | 'error'; text: string } | null;

// More > Deposits & Cancellation Fees (NexGain Bookings): a deposit when
// customers book, and a fee for cancelling late. Customers see these before
// they confirm. Deposits are paid by card through the owner's own Stripe account
// (see src/data/stripe.ts), or with Tyro when the owner chose that (Integrations ›
// Tyro), so they can only be switched on once one of them is set up.
export default function DepositsScreen() {
  const settings = useBookingSettings();
  const example = useBookingServices().find((s) => s.active && s.price !== null) ?? null;
  const [depositText, setDepositText] = useState<string | null>(null);
  const tyroDeposits = !!useTyro()?.connection?.onlinePayments;
  // Stripe, or Tyro when the owner chose it for deposits.
  const stripeReady = !!useStripeStatus()?.chargesEnabled || tyroDeposits;
  const [feeText, setFeeText] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);

  if (!settings) {
    return (
      <OwnerScreen>
        <PageHeader onBack={() => goBack()} title="Deposits & Cancellation Fees" />
        <Card>
          <Text style={styles.muted}>Loading…</Text>
        </Card>
      </OwnerScreen>
    );
  }

  async function save(changes: Partial<BookingSettings>) {
    const error = await updateBookingSettings(changes);
    setMessage(error ? { tone: 'error', text: error } : { tone: 'ok', text: 'Saved. Customers see this on your booking page straight away.' });
  }

  /** Saves the typed deposit (any amount above 0, or a % up to 100). */
  async function saveDeposit(type: 'fixed' | 'percent') {
    if (depositText === null) return;
    const checked = parseDepositText(depositText, type);
    if ('error' in checked) {
      setMessage({ tone: 'error', text: checked.error });
      return;
    }
    await save({ depositValue: checked.value });
    setDepositText(null);
  }

  /** Saves a typed cancellation fee (dollars, or a % up to 100). */
  async function saveAmount(text: string | null, type: 'fixed' | 'percent', key: 'cancellationFeeValue', reset: () => void) {
    if (text === null) return;
    const value = parsePriceText(text);
    if (value === undefined || value === null || (type === 'percent' && value > 100)) {
      setMessage({ tone: 'error', text: type === 'percent' ? 'Enter a percentage from 0 to 100.' : 'Enter an amount, e.g. 20 or 20.50.' });
      return;
    }
    await save({ [key]: value } as Partial<BookingSettings>);
    reset();
  }

  const depositsOn = settings.depositType !== 'none';
  const depositType = settings.depositType === 'percent' ? 'percent' : 'fixed';
  const unit = (type: 'fixed' | 'percent') => (type === 'percent' ? '%' : currencyCode());
  const exampleDeposit = example ? depositFor(example.price, settings) : 0;
  // The live example while typing: "A $40.00 Haircut = $10.00 deposit ($30.00 on the day)."
  const typed = depositText === null ? null : parseDepositText(depositText, depositType);
  const exampleRule: Pick<BookingSettings, 'depositType' | 'depositValue'> = typed && 'value' in typed ? { depositType, depositValue: typed.value } : settings;
  const exampleLine = example && depositsOn ? depositExample(example.name, example.price!, exampleRule) : null;
  const exampleFee = example ? cancellationFeeFor(example.price, settings) : 0;

  return (
    <OwnerScreen>
      <PageHeader
        onBack={() => goBack()}
        title="Deposits & Cancellation Fees"
        subtitle="Take a deposit when customers book, and charge a fee if they cancel late. Customers see this before they confirm."
      />
      <SaveNote message={message} />

      {tyroDeposits ? (
        <Card title="Payments" icon={OwnerIcons.wallet}>
          <Text style={styles.muted}>Deposits are taken with Tyro (More › Integrations › Tyro). Chair renters still use their own Stripe.</Text>
        </Card>
      ) : (
        <StripeConnectCard />
      )}

      <Card title="Deposits" icon={OwnerIcons.wallet}>
        <SwitchRow
          label="Take a deposit when customers book"
          hint={
            !stripeReady
              ? 'Connect Stripe first (above). Deposits are paid by card, so Stripe needs to be set up before you can take them.'
              : depositsOn
                ? 'Customers pay the deposit by card when they book. It comes off the price on the day.'
                : 'Off: customers book without a deposit.'
          }
          value={depositsOn}
          onChange={(on) => {
            if (on && !stripeReady) {
              setMessage({ tone: 'error', text: 'Deposits need Stripe so customers can pay by card. Tap “Connect Stripe to take deposits” above first.' });
              return;
            }
            setDepositText(null);
            save(on ? { depositType: 'fixed', depositValue: settings.depositValue > 0 ? settings.depositValue : 20 } : { depositType: 'none' });
          }}
        />
        {depositsOn && !stripeReady && (
          <Text style={styles.warn}>Deposits are on, but Stripe isn’t ready yet, so customers can book without paying one for now.</Text>
        )}
        {depositsOn && (
          <>
            <Segmented
              options={depositTypes()}
              value={depositType}
              onChange={(type) => {
                setDepositText(null);
                save({ depositType: type, depositValue: type === 'percent' ? Math.min(settings.depositValue, 100) : settings.depositValue });
              }}
            />
            <FormField label={depositType === 'percent' ? 'Deposit (% of the price, 1 to 100)' : `Deposit amount (${currencyCode()})`}>
              <TextField
                value={depositText ?? String(settings.depositValue)}
                onChangeText={setDepositText}
                onBlur={() => saveDeposit(depositType)}
                onSubmitEditing={() => saveDeposit(depositType)}
                keyboardType="decimal-pad"
                returnKeyType="done"
                maxLength={12}
                accessibilityLabel={depositType === 'percent' ? 'Deposit percentage' : 'Deposit amount'}
              />
            </FormField>
            {exampleLine && <Text style={styles.example}>{exampleLine}</Text>}
            <Text style={styles.muted}>
              {depositType === 'fixed' ? 'Any amount, with cents if you like (e.g. 12.50). ' : 'Any percentage up to 100 (e.g. 12.5). '}
              This is the business default. Staff can set their own deposit in My Services & Prices.
            </Text>
          </>
        )}
      </Card>

      <Card title="Cancellation Fee" icon={OwnerIcons.clock}>
        <SwitchRow
          label="Charge a fee for late cancellations"
          hint={
            settings.cancellationFeeEnabled
              ? 'Customers can cancel online right up to the appointment; late ones are charged the fee (taken from the deposit first).'
              : `Off: customers can cancel online up to ${settings.cancelNoticeHours} hours before, free (set in Bookings Settings).`
          }
          value={settings.cancellationFeeEnabled}
          onChange={(cancellationFeeEnabled) =>
            save({ cancellationFeeEnabled, ...(cancellationFeeEnabled && !settings.cancellationFeeValue ? { cancellationFeeValue: 20 } : {}) })
          }
        />
        {settings.cancellationFeeEnabled && (
          <>
            <Segmented
              options={AMOUNT_TYPES}
              value={settings.cancellationFeeType}
              onChange={(type) =>
                save({ cancellationFeeType: type, cancellationFeeValue: type === 'percent' ? Math.min(settings.cancellationFeeValue, 100) : settings.cancellationFeeValue })
              }
            />
            <FormField label={settings.cancellationFeeType === 'percent' ? 'Fee (% of the price)' : `Fee amount (${unit('fixed')})`}>
              <TextField
                value={feeText ?? String(settings.cancellationFeeValue)}
                onChangeText={setFeeText}
                onBlur={() => saveAmount(feeText, settings.cancellationFeeType, 'cancellationFeeValue', () => setFeeText(null))}
                keyboardType="decimal-pad"
                maxLength={10}
                accessibilityLabel="Cancellation fee amount"
              />
            </FormField>
            <ChoiceRow
              label="Counts as late"
              choices={WINDOW_CHOICES}
              value={settings.cancellationFeeHours}
              onChange={(cancellationFeeHours) => save({ cancellationFeeHours })}
            />
          </>
        )}
      </Card>

      <Card title="What Customers See" icon={OwnerIcons.info}>
        {example ? (
          <View style={styles.preview}>
            <Text style={styles.previewTitle}>
              For {example.name} ({formatPrice(example.price!)}):
            </Text>
            {exampleDeposit > 0 && (
              <>
                <Text style={styles.previewLine}>Deposit due today: {formatPrice(exampleDeposit)}</Text>
                <Text style={styles.previewLine}>Remaining on the day: {formatPrice(remainingAfterDeposit(example.price, exampleDeposit))}</Text>
              </>
            )}
            {exampleDeposit > 0 && (
              <Text style={styles.previewLine}>
                Cancel at least {settings.cancelNoticeHours} hours before and the deposit is refunded automatically. Cancel later and you keep it.
              </Text>
            )}
            {exampleFee > 0 ? (
              <Text style={styles.previewLine}>
                Cancelling less than {settings.cancellationFeeHours} hours before your appointment: a {formatPrice(exampleFee)} cancellation fee
                {exampleDeposit > 0 ? ' (the deposit goes towards it).' : '.'}
              </Text>
            ) : exampleDeposit > 0 ? null : (
              <Text style={styles.previewLine}>You can change or cancel online up to {settings.cancelNoticeHours} hours before.</Text>
            )}
          </View>
        ) : (
          <Text style={styles.muted}>Add a service with a price in Services & Prices to see a preview.</Text>
        )}
      </Card>
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  warn: { color: C.warning, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  preview: { gap: Spacing.two, padding: Spacing.three, borderRadius: Radius.medium, backgroundColor: C.warningSoft },
  previewTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  previewLine: { color: C.text, fontSize: 14, lineHeight: 20 },
  example: { color: C.text, fontSize: 16, lineHeight: 22, fontWeight: '700' },
});
