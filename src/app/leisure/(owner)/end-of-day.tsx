import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { DateField, FormField } from '@/components/owner/form';
import { Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C } from '@/constants/theme';
import { formatMoney } from '@/data/payroll';
import { useSales } from '@/systems/hospitality/data/menu';
import { SaleForm } from '@/systems/leisure/components/owner/sale-form';
import { addDays, dateKey, recordLeisureSale, salesIn, startOfDay } from '@/systems/leisure/data/sales';

// End of day (NexGain Entertainment & Leisure): a whole day's takings by sales
// type, with the day's guests and how it was paid (cash takings go here until
// the card machine is linked). Saved as one entry for that day; it has no time
// of day, so "Busiest times" leaves it out.
export default function LeisureEndOfDayScreen() {
  const sales = useSales();
  const [day, setDay] = useState(startOfDay(new Date()));
  const future = day > startOfDay(new Date());
  const alreadyThatDay = salesIn(sales, day, addDays(day, 1)).filter((s) => s.source === 'day').length;

  return (
    <OwnerScreen>
      <PageHeader title="End of day" subtitle="Type the day’s takings for each sales type." onBack={() => goBack('/leisure/sales')} />

      <Card>
        <FormField label="Day">
          <DateField label="Sales day" value={day} onChange={(d) => setDay(startOfDay(d))} />
        </FormField>
        {future && <Text style={styles.error}>That day hasn’t happened yet.</Text>}
        {alreadyThatDay > 0 && (
          <Text style={styles.warning}>
            You’ve already saved {alreadyThatDay === 1 ? 'an end-of-day entry' : `${alreadyThatDay} end-of-day entries`} for this day. Saving again adds to it.
          </Text>
        )}
      </Card>

      <SaleForm
        saveLabel="Save the day’s takings"
        defaultPayment="cash"
        notePlaceholder="Note (optional)"
        disabled={future}
        onSave={async ({ amounts, guests, payment, note }) => {
          // Saved at the end of that day (in the phone's time).
          const soldAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 0);
          const sale = await recordLeisureSale(amounts, { source: 'day', soldAt, guests, payment, note });
          return `Saved ${formatMoney(sale.total)} for ${dateKey(day) === dateKey(new Date()) ? 'today' : day.toLocaleDateString()}.`;
        }}
      />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  error: { color: C.danger, fontSize: 13, fontWeight: '600' },
  warning: { color: C.warning, fontSize: 13, lineHeight: 18 },
});
