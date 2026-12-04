import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';

import { Segmented } from '@/components/owner/invoices-ui';
import { goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { formatMoney } from '@/data/payroll';
import { InvoiceForm, type InvoiceFormWords } from '@/systems/hospitality/components/owner/invoice-form';
import { SaleForm } from '@/systems/leisure/components/owner/sale-form';
import { recordLeisureSale } from '@/systems/leisure/data/sales';

type Mode = 'sale' | 'invoice';
const MODES: { value: Mode; label: string }[] = [
  { value: 'sale', label: 'Sale' },
  { value: 'invoice', label: 'Send as invoice' },
];

/** Invoice wording for venues: packages, not menu items. */
const PACKAGE_WORDS: InvoiceFormWords = {
  linesTitle: 'Packages & extras',
  linesHint: 'What the customer is paying for, e.g. Kids party package × 20 guests at $35, or Exclusive venue hire $1,800. Amounts include GST.',
  linePlaceholder: 'e.g. Kids party package',
  notePlaceholder: 'e.g. Zara’s 8th birthday, Sat 6 Dec, 20 kids',
};

// Record sale (NexGain Entertainment & Leisure): the amount for each sales
// type, guests and card / cash, then Save. "Send as invoice" (parties, groups,
// corporate packages): the customer's details and the package lines, saved and
// emailed as an invoice that can be marked paid, unpaid or overdue.
export default function LeisureRecordSaleScreen() {
  // ?mode=invoice opens straight on "Send as invoice" (from Sales › New party / group invoice).
  const params = useLocalSearchParams<{ mode?: string }>();
  const [mode, setMode] = useState<Mode>(params.mode === 'invoice' ? 'invoice' : 'sale');

  return (
    <OwnerScreen>
      <PageHeader
        title={mode === 'invoice' ? 'New party / group invoice' : 'Record sale'}
        subtitle={mode === 'invoice' ? 'For parties, groups and corporate packages. Add the packages, then send it.' : 'Type the amount for each sales type, then save.'}
        onBack={() => goBack('/leisure/sales')}
      />
      <Segmented options={MODES} value={mode} onChange={setMode} />

      {mode === 'invoice' ? (
        <InvoiceForm entries={[]} onDone={() => undefined} words={PACKAGE_WORDS} startWithLine />
      ) : (
        <SaleForm
          saveLabel="Save sale"
          defaultPayment="card"
          notePlaceholder="e.g. Lane 4, walk-in group"
          onSave={async ({ amounts, guests, payment, note }) => {
            const sale = await recordLeisureSale(amounts, { source: 'sale', guests, payment, note });
            return `Sale saved: ${formatMoney(sale.total)}. Ready for the next one.`;
          }}
        />
      )}
    </OwnerScreen>
  );
}
