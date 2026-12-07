import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { SaveNote } from '@/systems/bookings/components/owner/booking-ui';
import { Checkbox, FormField, TextField } from '@/systems/bookings/components/owner/form';
import { Segmented } from '@/systems/bookings/components/owner/invoices-ui';
import { Card, OwnerIcons } from '@/systems/bookings/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { formatDuration } from '@/systems/bookings/data/booking-time';
import {
  currencyCode,
  currencySymbol,
  depositExample,
  depositRuleFor,
  depositRuleText,
  doesService,
  formatPrice,
  parseDepositText,
  priceKey,
  setStaffDeposit,
  setStaffService,
  sortedServices,
  useBookingServices,
  useBookingSettings,
  useStaffPrices,
  type StaffDepositType,
  type BookingService,
  type BookingStaff,
} from '@/systems/bookings/data/bookings';

/** "55", "55.50", "$55" -> 55; "" -> null (usual price); anything else -> undefined. */
export function parsePriceText(text: string): number | null | undefined {
  const t = text.trim().replace(/^[$£€]/, '').replace(/,/g, '');
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return undefined;
  return Number(t);
}

type Note = { tone: 'ok' | 'error'; text: string };

/**
 * A person's Services & Prices: tick the services they do and set their own
 * price for each (blank = the usual price). Customers only see the services a
 * person ticked, at that person's price. `mine` = the person is looking at their own.
 * `pricesLocked`: the person can tick services but their prices are set by the
 * owner (staff on wages; only commission workers and chair renters set their own).
 */
export function StaffPricesCard({ person, mine = false, pricesLocked = false }: { person: BookingStaff; mine?: boolean; pricesLocked?: boolean }) {
  const services = sortedServices(useBookingServices()).filter((s) => s.active);
  const prices = useStaffPrices();
  const [message, setMessage] = useState<Note | null>(null);
  const first = person.name.split(' ')[0];
  const ticked = services.filter((s) => doesService(person.id, s.id, prices)).length;

  return (
    <>
      <Card title={mine ? 'My Services & Prices' : 'Services & Prices'} icon={OwnerIcons.money}>
        {pricesLocked ? (
          <Text style={styles.muted}>
            Tick the services you do. Your prices are set by the owner. Customers only see the ticked services when they pick you.
          </Text>
        ) : (
          <Text style={styles.muted}>
            {mine ? 'Tick the services you do and set your price.' : `Tick the services ${first} does and set ${person.isOwner ? 'your' : 'their'} price.`} Leave a price blank
            to use the usual price. Customers only see the ticked services when they pick {mine || person.isOwner ? 'you' : first}.
          </Text>
        )}
        {services.length === 0 ? (
          <Text style={styles.muted}>There are no services yet. {mine ? 'Ask the owner to add them' : 'Add them'} in Services & Prices.</Text>
        ) : (
          <>
            {ticked === 0 && (
              <Text style={styles.warn}>{mine ? 'You don’t' : `${first} doesn’t`} do any services yet, so customers can’t book {mine ? 'you' : 'them'}.</Text>
            )}
            {services.map((s, i) => (
              <ServiceRow
                key={s.id}
                service={s}
                person={person}
                does={doesService(person.id, s.id, prices)}
                own={prices.get(priceKey(person.id, s.id)) ?? null}
                locked={pricesLocked}
                first={i === 0}
                onDone={setMessage}
              />
            ))}
          </>
        )}
        <SaveNote message={message} />
      </Card>
      <StaffDepositCard person={person} mine={mine} />
    </>
  );
}

/**
 * A person's own deposit: the business default, or their own flat amount or
 * percentage. Customers who book this person pay it (see private.staff_deposit).
 */
function StaffDepositCard({ person, mine }: { person: BookingStaff; mine: boolean }) {
  const settings = useBookingSettings();
  const services = sortedServices(useBookingServices()).filter((s) => s.active);
  const prices = useStaffPrices();
  const [choice, setChoice] = useState<StaffDepositType | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [message, setMessage] = useState<Note | null>(null);
  const [busy, setBusy] = useState(false);
  const type = choice ?? person.depositType;
  const first = person.name.split(' ')[0];
  const business = settings ? { depositType: settings.depositType, depositValue: settings.depositValue } : { depositType: 'none' as const, depositValue: 0 };

  // A live example with one of their own services, at their price.
  const priceFor = (s: BookingService) => prices.get(priceKey(person.id, s.id)) ?? s.price;
  const sample = services.find((s) => doesService(person.id, s.id, prices) && priceFor(s) !== null) ?? null;
  const typed = text === null || type === 'default' ? null : parseDepositText(text, type);
  const rule =
    type === 'default'
      ? business
      : typed && 'value' in typed
        ? { depositType: type, depositValue: typed.value }
        : depositRuleFor(person.depositType === type ? person : null, business);
  const showExample = type === 'default' || person.depositType === type || (!!typed && 'value' in typed);
  const example = sample && showExample ? depositExample(sample.name, priceFor(sample)!, rule) : null;

  async function store(depositType: StaffDepositType, value: number) {
    setBusy(true);
    const error = await setStaffDeposit(person.id, depositType, value);
    setBusy(false);
    if (error) return setMessage({ tone: 'error', text: error });
    setChoice(null);
    setText(null);
    setMessage({
      tone: 'ok',
      text: depositType === 'default' ? 'Saved: using the business deposit.' : `Saved: ${depositRuleText({ depositType, depositValue: value })} deposit.`,
    });
  }

  function pick(next: StaffDepositType) {
    setText(null);
    setMessage(null);
    if (next === 'default') {
      setChoice(null);
      if (person.depositType !== 'default') store('default', 0);
      return;
    }
    // Already had their own amount: keep it (a % can't go over 100).
    if (person.depositType !== 'default') {
      store(next, next === 'percent' ? Math.min(person.depositValue, 100) : person.depositValue);
      return;
    }
    // No amount yet: wait for them to type one.
    setChoice(next);
    setMessage({ tone: 'ok', text: next === 'percent' ? 'Now type the percentage below.' : 'Now type the amount below.' });
  }

  function saveAmount() {
    if (type === 'default' || text === null) return;
    const checked = parseDepositText(text, type);
    if ('error' in checked) return setMessage({ tone: 'error', text: checked.error });
    if (checked.value === person.depositValue && type === person.depositType) return setText(null);
    store(type, checked.value);
  }

  const shown = text ?? (type !== 'default' && person.depositType === type ? String(person.depositValue) : '');

  return (
    <Card title={mine ? 'My Deposit' : 'Deposit'} icon={OwnerIcons.wallet}>
      <Text style={styles.muted}>
        The deposit customers pay when they book {mine || person.isOwner ? 'you' : first}. Business default: {depositRuleText(business)}.
      </Text>
      <Segmented
        options={[
          { value: 'default', label: 'Use business default' },
          { value: 'fixed', label: `Flat amount (${currencySymbol()})` },
          { value: 'percent', label: 'Percentage (%)' },
        ]}
        value={type}
        onChange={(next) => !busy && pick(next)}
      />
      {type !== 'default' && (
        <FormField label={type === 'percent' ? 'Deposit (% of the price, 1 to 100)' : `Deposit amount (${currencyCode()})`}>
          <TextField
            value={shown}
            onChangeText={setText}
            onBlur={saveAmount}
            onSubmitEditing={saveAmount}
            placeholder={type === 'percent' ? 'e.g. 25' : 'e.g. 20 or 12.50'}
            keyboardType="decimal-pad"
            returnKeyType="done"
            maxLength={12}
            accessibilityLabel={type === 'percent' ? 'Deposit percentage' : 'Deposit amount'}
          />
        </FormField>
      )}
      {example && <Text style={styles.example}>{example}</Text>}
      <SaveNote message={message} />
    </Card>
  );
}

function ServiceRow({
  service,
  person,
  does,
  own,
  locked = false,
  first,
  onDone,
}: {
  service: BookingService;
  person: BookingStaff;
  does: boolean;
  own: number | null;
  /** The price is set by the owner: shown, not editable. */
  locked?: boolean;
  first: boolean;
  onDone: (m: Note) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = text ?? (own === null ? '' : String(own));

  async function toggle() {
    if (busy) return;
    setBusy(true);
    const parsed = text === null ? own : parsePriceText(text);
    const error = await setStaffService(person.id, service.id, !does, parsed === undefined ? null : parsed);
    setBusy(false);
    setText(null);
    onDone(error ? { tone: 'error', text: error } : { tone: 'ok', text: `${service.name}: ${does ? 'removed' : 'added'}.` });
  }

  async function save() {
    if (text === null) return;
    const parsed = parsePriceText(text);
    if (parsed === undefined) {
      onDone({ tone: 'error', text: `${service.name}: enter a price like 55 or 55.50, or leave it blank.` });
      return;
    }
    if (parsed === own) return setText(null);
    const error = await setStaffService(person.id, service.id, true, parsed);
    setText(null);
    onDone(
      error
        ? { tone: 'error', text: error }
        : { tone: 'ok', text: parsed === null ? `${service.name}: back to the usual price.` : `${service.name}: ${formatPrice(parsed)} for ${person.name}.` },
    );
  }

  return (
    <View style={[styles.row, !first && styles.divider]}>
      <Pressable
        onPress={toggle}
        disabled={busy}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: does, disabled: busy }}
        accessibilityLabel={`${person.name} does ${service.name}`}
        style={styles.tick}>
        <Checkbox checked={does} />
        <View style={styles.flex}>
          <Text style={[styles.title, !does && styles.off]}>{service.name}</Text>
          <Text style={styles.muted}>
            {formatDuration(service.durationMinutes)} · usual {service.price === null ? 'no price' : formatPrice(service.price)}
          </Text>
        </View>
      </Pressable>
      {does && locked && (
        <Text style={styles.price} accessibilityLabel={`Your price for ${service.name}`}>
          {own !== null ? formatPrice(own) : service.price === null ? '—' : formatPrice(service.price)}
        </Text>
      )}
      {does && !locked && (
        <View style={styles.input}>
          <TextField
            value={shown}
            onChangeText={setText}
            onBlur={save}
            onSubmitEditing={save}
            placeholder={service.price === null ? '—' : String(service.price)}
            keyboardType="decimal-pad"
            returnKeyType="done"
            maxLength={10}
            accessibilityLabel={`${person.name}’s price for ${service.name} (${currencyCode()})`}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  warn: { color: C.warning, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  title: { color: C.text, fontSize: 15, fontWeight: '600' },
  off: { color: C.textSecondary },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two },
  tick: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 44 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  flex: { flex: 1 },
  input: { width: 104 },
  price: { color: C.text, fontSize: 15, fontWeight: '700', minWidth: 72, textAlign: 'right' },
  example: { color: C.text, fontSize: 15, lineHeight: 21, fontWeight: '700' },
});
